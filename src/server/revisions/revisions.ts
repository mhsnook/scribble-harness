import type { SequencedBatch, WriteBatch } from 'party-db'

import {
	type BlockRow,
	checkChangeSize,
	type DraftChange,
	draftChangeSchema,
	type DraftSaved,
} from '../../shared/draft'
import { idSchema, type Reference } from '../../shared/plan/schema'
import {
	acceptBlockers,
	cannotAnswer,
	cannotComment,
	cannotDecline,
	cannotEditRevision,
	cannotReopen,
	cannotReply,
	cannotResolve,
	cannotRestore,
	cannotSubmit,
	cannotWithdraw,
	cannotWrite,
	type Comment,
	oidSchema,
	openSourceRequests,
	type Revision,
	type Version,
} from '../../shared/revision'
import {
	type CommentRow,
	fromComment,
	fromRevision,
	fromVersion,
	type RevisionRow,
	toComment,
	toRevision,
	toVersion,
	type VersionRow,
} from '../../shared/revision-sync'
import {
	type AcceptPreview,
	acceptRevisionRequestSchema,
	type OpenedDraft,
	addCommentRequestSchema,
	answerSourceRequestSchema,
	declineRevisionRequestSchema,
	editRevisionRequestSchema,
	type RevisionsRpc,
	resolveCommentRequestSchema,
	type SaveVersionRequest,
	saveVersionRequestSchema,
	startRevisionRequestSchema,
} from '../../shared/revisions-rpc'
import {
	type MergeResult,
	mergeSnapshots,
	type Picks,
	sameJson,
	type Snapshot,
	snapshotFromBlocks,
	snapshotFromFiles,
	snapshotToBlocks,
	snapshotToFiles,
} from '../../shared/version'
import { type BlockDbRow, putDraftBlock, readDraftBlocks, toBlock } from '../blocks'
import { StaleHeadError, type StoredCommit, type VersionStore } from '../versions/store'
import { draftDelta, landedDraft } from './landing'
import { cachedFiles, cacheFiles } from './version-cache'

/** What the Article Agent lends this module. */
export type RevisionsHost = {
	storage: DurableObjectStorage
	/** The party-db core's `commit`, the one write path to a synced table. */
	commit: (batches: WriteBatch[]) => Promise<SequencedBatch[]>
	store: () => VersionStore
	/** The References the Plan holds now. */
	references: () => readonly Reference[]
}

const MAIN = 'main'

/** How many times one call re-reads the head and runs again after `StaleHeadError`. */
const STALE_HEAD_RETRIES = 3

/** How far back `adoptOrphans` walks, so that a repo with no rows at all does not
 * read its whole history in one call. */
const ORPHANS_AT_MOST = 20

/**
 * Versions, Revisions and Comments — `docs/revisions.md`. The Article Agent holds
 * one of these and delegates every `RevisionsRpc` method to it.
 *
 * Every call that writes git, and every call that moves a Revision or a Comment,
 * runs through `serial`, one at a time per Article.
 */
export class Revisions implements RevisionsRpc {
	#queue: Promise<unknown> = Promise.resolve()

	constructor(private readonly host: RevisionsHost) {}

	private get sql(): SqlStorage {
		return this.host.storage.sql
	}

	/**
	 * Runs `work` after every call queued before it has settled. A Durable Object
	 * takes the next message at every `await`, so two saves would otherwise both read
	 * one head and one of them would lose.
	 *
	 * The queue lives in memory and is lost with the instance, which is safe because
	 * every call it holds is lost with it too. What a lost call leaves half done is in
	 * git and SQLite, and `adoptOrphans` finishes it.
	 */
	private serial<T>(work: () => Promise<T>): Promise<T> {
		const run = this.#queue.then(work)
		this.#queue = run.catch(() => undefined)
		return run
	}

	// Versions

	saveVersion(request: unknown): Promise<Version> {
		const asked = saveVersionRequestSchema.parse(request)

		return this.serial(() =>
			this.onFreshHead(MAIN, async () => {
				const saved = await this.saveDraft(asked, 'refuse')
				await this.host.commit([versionBatch(saved.version)])
				return saved.version
			}),
		)
	}

	async readVersion(oid: unknown): Promise<Snapshot> {
		const asked = oidSchema.parse(oid)
		if (this.findVersion(asked) === null) {
			throw new Error(`No Version carries the oid ${asked}.`)
		}

		return this.snapshotOf(asked)
	}

	async readDraft(): Promise<Snapshot> {
		return this.draftSnapshot()
	}

	/** Synchronous inside, so no landing can fall between the two reads. */
	async openDraft(): Promise<OpenedDraft> {
		return {
			blocks: this.draftRows(),
			landedOids: this.rows<{ oid: string }>(`SELECT oid FROM landed_merge`).map(
				(row) => row.oid,
			),
		}
	}

	// Revisions

	startRevision(request: unknown): Promise<Revision> {
		const asked = startRevisionRequestSchema.parse(request)

		return this.serial(() =>
			this.onFreshHead(MAIN, async () => {
				const base = await this.saveDraft(
					{ message: `Saved to start Revision “${asked.title}”`, author: asked.author },
					'skip',
				)

				const now = Date.now()
				const revision: Revision = {
					id: crypto.randomUUID(),
					title: asked.title,
					...(asked.description === undefined ? {} : { description: asked.description }),
					author: asked.author,
					state: 'drafting',
					baseOid: base.version.oid,
					headOid: null,
					mergedOid: null,
					createdAt: now,
					updatedAt: now,
					submittedAt: null,
					decidedAt: null,
					decidedBy: null,
				}

				// The copy lands before the row, so a subscriber that sees the
				// Revision can list its Blocks.
				this.host.storage.transactionSync(() => {
					for (const block of snapshotToBlocks(base.snapshot)) {
						this.putRevisionBlock(revision.id, block, now)
					}
				})
				await this.host.commit([
					...(base.saved ? [versionBatch(base.version)] : []),
					revisionBatch('insert', revision),
				])

				return revision
			}),
		)
	}

	editRevision(id: unknown, request: unknown): Promise<Revision> {
		const asked = editRevisionRequestSchema.parse(request)

		return this.move(id, cannotEditRevision, (revision) => {
			const edited: Revision = { ...revision, title: asked.title ?? revision.title }
			if (asked.description === null) delete edited.description
			else if (asked.description !== undefined) edited.description = asked.description

			return edited
		})
	}

	async listRevisionBlocks(revisionId: unknown): Promise<BlockRow[]> {
		const revision = this.revision(revisionId)

		return this.revisionBlocks(revision.id)
	}

	/** Not serial, because it runs no `await`, so no other call can fall between its
	 * guard and its write. */
	async saveRevisionBlocks(revisionId: unknown, change: unknown): Promise<DraftSaved> {
		const revision = this.revision(revisionId)
		const { blocks, removed } = draftChangeSchema.parse(change) as DraftChange
		refuse(cannotWrite(revision))
		checkChangeSize({ blocks, removed })

		const savedAt = Date.now()
		this.host.storage.transactionSync(() => {
			for (const id of removed) {
				this.sql.exec(
					`DELETE FROM revision_block WHERE revision_id = ? AND id = ?`,
					revision.id,
					id,
				)
			}
			for (const block of blocks) this.putRevisionBlock(revision.id, block, savedAt)
		})

		return { savedAt, written: blocks.length, removed: removed.length }
	}

	saveRevisionVersion(revisionId: unknown, request: unknown): Promise<Version> {
		const id = idSchema.parse(revisionId)
		const asked = saveVersionRequestSchema.parse(request)

		return this.serial(() =>
			this.onFreshHead(id, async () => {
				const revision = this.revision(id)
				refuse(cannotWrite(revision))

				const parent = revision.headOid ?? revision.baseOid
				const snapshot = snapshotFromBlocks(
					this.revisionBlocks(id),
					this.host.references(),
				)
				if (sameBlocks(snapshot, await this.snapshotOf(parent))) {
					const since = revision.headOid === null ? 'it started' : 'its newest Version'
					throw new Error(
						`Nothing in Revision “${revision.title}” has changed since ${since}. Write in it, then save a Version.`,
					)
				}

				const version = await this.writeVersion({
					branch: id,
					parents: [parent],
					snapshot,
					...asked,
					revisionId: id,
				})
				const moved: Revision = {
					...revision,
					headOid: version.oid,
					updatedAt: Date.now(),
				}
				await this.host.commit([versionBatch(version), revisionBatch('update', moved)])

				return version
			}),
		)
	}

	/**
	 * Saves a Version of what was typed since the Revision's newest Version first,
	 * because the Redline and Accepting read that Version and not `revision_block`.
	 *
	 * `saveRevisionBlocks` does not wait in the queue, so a save can land after the
	 * first read and before the row turns submitted. Once the row is submitted every
	 * save is refused, so a second read then sees every save that landed, and
	 * `saveLateWriting` puts what the first missed into one more Version.
	 */
	submitRevision(id: unknown): Promise<Revision> {
		const revisionId = idSchema.parse(id)

		return this.serial(async () => {
			await this.onFreshHead(revisionId, async () => {
				const revision = this.revision(revisionId)
				if (revision.state !== 'drafting') refuse(cannotSubmit(revision))

				const parent = revision.headOid ?? revision.baseOid
				const typed = snapshotFromBlocks(
					this.revisionBlocks(revisionId),
					this.host.references(),
				)
				const unsaved = !sameBlocks(typed, await this.snapshotOf(parent))
				if (!unsaved) refuse(cannotSubmit(revision))

				const version = unsaved
					? await this.writeVersion({
							branch: revisionId,
							parents: [parent],
							snapshot: typed,
							message: `Saved before submitting Revision “${revision.title}”`,
							author: revision.author,
							revisionId,
						})
					: null
				const now = Date.now()
				const submitted: Revision = {
					...revision,
					headOid: version?.oid ?? revision.headOid,
					state: 'submitted',
					submittedAt: now,
					updatedAt: now,
				}
				await this.host.commit([
					...(version === null ? [] : [versionBatch(version)]),
					revisionBatch('update', submitted),
				])
			})

			return this.onFreshHead(revisionId, () => this.saveLateWriting(revisionId))
		})
	}

	/** Saves what `revision_block` holds beyond the head of a submitted Revision as
	 * one more Version, and answers with the Revision either way. */
	private async saveLateWriting(revisionId: string): Promise<Revision> {
		const revision = this.revision(revisionId)
		const parent = revision.headOid ?? revision.baseOid
		const typed = snapshotFromBlocks(
			this.revisionBlocks(revisionId),
			this.host.references(),
		)
		if (sameBlocks(typed, await this.snapshotOf(parent))) return revision

		const version = await this.writeVersion({
			branch: revisionId,
			parents: [parent],
			snapshot: typed,
			message: `Saved before submitting Revision “${revision.title}”`,
			author: revision.author,
			revisionId,
		})
		const moved: Revision = { ...revision, headOid: version.oid, updatedAt: Date.now() }
		await this.host.commit([versionBatch(version), revisionBatch('update', moved)])

		return moved
	}

	withdrawRevision(id: unknown): Promise<Revision> {
		return this.move(id, cannotWithdraw, (revision) => ({
			...revision,
			state: 'drafting',
			submittedAt: null,
		}))
	}

	declineRevision(id: unknown, request: unknown): Promise<Revision> {
		const asked = declineRevisionRequestSchema.parse(request)

		return this.move(id, cannotDecline, (revision, now) => ({
			...revision,
			state: 'declined',
			decidedAt: now,
			decidedBy: asked.author,
		}))
	}

	restoreRevision(id: unknown): Promise<Revision> {
		return this.move(id, cannotRestore, (revision) => ({
			...revision,
			state: 'drafting',
			submittedAt: null,
			decidedAt: null,
			decidedBy: null,
		}))
	}

	// Accepting

	async previewAccept(id: unknown): Promise<AcceptPreview> {
		const revision = this.revision(id)
		const reading = await this.readForAccept(revision, {})

		return {
			conflicts: reading.merge.conflicts,
			openSourceRequests: openSourceRequests(revision.id, reading.comments),
			draftUnsaved: reading.draftUnsaved,
			blockers: reading.blockers,
		}
	}

	/**
	 * `docs/revisions.md`, "Accepting". A `StaleHeadError` from any push means `main`
	 * holds a commit this table has no row for. `adoptOrphans` records it, and the
	 * whole Accept runs again from the first step.
	 */
	acceptRevision(id: unknown, request: unknown): Promise<Revision> {
		const revisionId = idSchema.parse(id)
		const asked = acceptRevisionRequestSchema.parse(request)

		return this.serial(() =>
			this.onFreshHead(MAIN, (retrying) =>
				this.acceptOnce(revisionId, asked.picks, asked.author, retrying),
			),
		)
	}

	private async acceptOnce(
		id: string,
		picks: Picks,
		author: string,
		retrying: boolean,
	): Promise<Revision> {
		const revision = this.revision(id)
		// Answers with the Revision when `adoptOrphans` has landed the merge an earlier
		// pass pushed, so a retry writes no second merge.
		if (retrying && revision.state === 'accepted') return revision

		// Steps 1 and 2 read the same Draft, so the refusals of step 2 come first and a
		// refused Accept saves no Version.
		const reading = await this.readForAccept(revision, picks)
		if (reading.blockers.length > 0) {
			throw new Error(
				[...new Set(reading.blockers.map((blocker) => blocker.reason))].join(' '),
			)
		}
		if (!reading.merge.ok || revision.headOid === null) {
			throw new Error(`Revision “${revision.title}” cannot be merged.`)
		}

		// Step 1.
		let draftHead = reading.newest
		if (reading.draftUnsaved) {
			draftHead = await this.writeVersion({
				branch: MAIN,
				parents: draftHead === null ? [] : [draftHead.oid],
				snapshot: reading.draft,
				message: `Saved before Accepting Revision “${revision.title}”`,
				author,
				revisionId: null,
			})
			await this.host.commit([versionBatch(draftHead)])
		}
		if (draftHead === null) throw new Error('The Draft has no Version to merge into.')

		// Step 3. The merge commit carries the whole merged tree.
		const merged = reading.merge.snapshot
		const merge = await this.writeVersion({
			branch: MAIN,
			parents: [draftHead.oid, revision.headOid],
			snapshot: merged,
			message: `Accept Revision “${revision.title}”`,
			author,
			revisionId: null,
		})

		// Steps 4 and 5.
		return this.landMerge(revision, merge, reading.draft, merged, author, Date.now())
	}

	/**
	 * Lands `merged` on the Draft as it stands and marks the Revision Accepted.
	 * `base` is the Draft the merge commit was built from. Reading the `block` table
	 * and writing it share one synchronous transaction, so an autosave cannot land
	 * between them, and `landedDraft` keeps one that landed earlier.
	 *
	 * Runs again when `adoptOrphans` finds a merge that a lost call pushed. A merge
	 * that `landed_merge` records is not landed twice, because the writer may have
	 * deleted since a Block it added, and a second landing would bring it back.
	 */
	private async landMerge(
		revision: Revision,
		merge: Version,
		base: Snapshot,
		merged: Snapshot,
		decidedBy: string,
		decidedAt: number,
	): Promise<Revision> {
		this.host.storage.transactionSync(() => {
			const [already] = this.rows(`SELECT oid FROM landed_merge WHERE oid = ?`, merge.oid)
			if (already !== undefined) return

			const live = this.draftRows()
			const landed = landedDraft(
				base,
				snapshotFromBlocks(live, this.host.references()),
				merged,
			)
			const { upserts, removed } = draftDelta(live, landed)
			for (const id of removed) this.sql.exec(`DELETE FROM block WHERE id = ?`, id)
			for (const block of upserts) putDraftBlock(this.sql, block, Date.now())
			this.sql.exec(
				`INSERT INTO landed_merge (oid, landed_at) VALUES (?, ?)`,
				merge.oid,
				Date.now(),
			)
		})

		const accepted: Revision = {
			...revision,
			state: 'accepted',
			mergedOid: merge.oid,
			decidedAt,
			decidedBy,
			updatedAt: decidedAt,
		}
		await this.host.commit([
			versionBatch({ ...merge, acceptedRevisionId: revision.id }),
			revisionBatch('update', accepted),
		])

		return accepted
	}

	private async readForAccept(revision: Revision, picks: Picks) {
		const newest = this.newestDraftVersion()
		const draft = this.draftSnapshot()
		const read = await this.snapshotsOf([
			revision.baseOid,
			revision.headOid ?? revision.baseOid,
			newest?.oid ?? revision.baseOid,
		])
		const base = read.get(revision.baseOid)!
		const head = read.get(revision.headOid ?? revision.baseOid)!
		const merge: MergeResult = mergeSnapshots({ base, draft, revision: head }, picks)
		const comments = this.commentsOf(revision.id)
		const draftUnsaved = newest === null || !sameJson(draft, read.get(newest.oid))

		return {
			newest,
			draft,
			merge,
			comments,
			draftUnsaved,
			blockers: acceptBlockers(revision, comments, merge),
		}
	}

	// Comments

	addComment(revisionId: unknown, request: unknown): Promise<Comment> {
		const id = idSchema.parse(revisionId)
		const asked = addCommentRequestSchema.parse(request)

		return this.serial(async () => {
			const revision = this.revision(id)
			refuse(cannotComment(revision))
			if (asked.parentId !== undefined) {
				refuse(
					cannotReply(
						this.findComment(asked.parentId) ?? undefined,
						asked.parentId,
						id,
						asked.type,
					),
				)
			}

			const comment: Comment = {
				id: crypto.randomUUID(),
				revisionId: id,
				type: asked.type,
				anchor: asked.anchor,
				body: asked.body,
				author: asked.author,
				state: 'open',
				parentId: asked.parentId ?? null,
				referenceId: null,
				versionOid: revision.headOid ?? revision.baseOid,
				createdAt: Date.now(),
				resolvedAt: null,
				resolvedBy: null,
			}
			await this.host.commit([commentBatch('insert', comment)])

			return comment
		})
	}

	resolveComment(id: unknown, request: unknown): Promise<Comment> {
		const asked = resolveCommentRequestSchema.parse(request)

		return this.moveComment(
			id,
			(comment) => cannotResolve(comment, asked.author),
			(comment, now) => ({
				...comment,
				state: 'resolved',
				resolvedAt: now,
				resolvedBy: asked.author,
			}),
		)
	}

	reopenComment(id: unknown): Promise<Comment> {
		return this.moveComment(id, cannotReopen, (comment) => ({
			...comment,
			state: 'open',
			referenceId: null,
			resolvedAt: null,
			resolvedBy: null,
		}))
	}

	answerSourceRequest(id: unknown, request: unknown): Promise<Comment> {
		const asked = answerSourceRequestSchema.parse(request)

		return this.moveComment(
			id,
			(comment) =>
				cannotAnswer(
					comment,
					asked.referenceId,
					this.host.references().map((reference) => reference.id),
				),
			(comment, now) => ({
				...comment,
				state: 'resolved',
				referenceId: asked.referenceId,
				resolvedAt: now,
				resolvedBy: asked.author,
			}),
		)
	}

	// Recovery

	/**
	 * Records the commits at the head of `branch` that no `version` row names, oldest
	 * first. A call that pushed and was lost before it committed its rows leaves such a
	 * commit, and the next push to that branch meets it as `StaleHeadError`.
	 *
	 * A merge on `main` whose second parent is a Revision's head is an Accept that
	 * stopped after step 3, so this runs steps 4 and 5 for it. The next pass of the
	 * caller then finds the Revision Accepted rather than pushing a second merge.
	 */
	private async adoptOrphans(branch: string): Promise<void> {
		const store = this.host.store()
		const orphans: StoredCommit[] = []
		let oid = await store.head(branch)
		while (oid !== null && this.findVersion(oid) === null) {
			if (orphans.length === ORPHANS_AT_MOST) break
			const found = await store.readCommit(oid)
			if (found === null) break
			orphans.unshift(found)
			oid = found.parents[0] ?? null
		}
		if (orphans.length === 0) return

		const revisionId = branch === MAIN ? null : branch
		// A commit's time is in whole seconds and a row's in milliseconds, so each
		// adopted row is kept after the row it follows, because the client orders
		// Versions by `createdAt`.
		let after = this.findVersion(orphans[0]!.parents[0] ?? '')?.createdAt ?? -Infinity
		const versions = orphans.map((found): Version => {
			after = Math.max(found.time * 1000, after + 1)
			return {
				oid: found.oid,
				revisionId,
				message: found.message.trimEnd(),
				author: found.author,
				parentOids: found.parents,
				acceptedRevisionId: null,
				createdAt: after,
			}
		})
		const newest = versions.at(-1)!

		if (revisionId !== null) {
			const revision = this.findRevision(revisionId)
			const batches = [versionBatch(...versions)]
			if (revision !== null) {
				batches.push(
					revisionBatch('update', {
						...revision,
						headOid: newest.oid,
						updatedAt: Date.now(),
					}),
				)
			}
			await this.host.commit(batches)
			return
		}

		const merged =
			newest.parentOids.length === 2 ? this.revisionAtHead(newest.parentOids[1]!) : null
		if (merged === null) {
			await this.host.commit([versionBatch(...versions)])
			return
		}

		if (versions.length > 1)
			await this.host.commit([versionBatch(...versions.slice(0, -1))])
		const read = await this.snapshotsOf([newest.parentOids[0]!, newest.oid])
		await this.landMerge(
			merged,
			newest,
			read.get(newest.parentOids[0]!)!,
			read.get(newest.oid)!,
			newest.author,
			newest.createdAt,
		)
	}

	/** Runs `work` again after recording what moved `branch`, a bounded number of
	 * times. `retrying` is true on every run after the first. */
	private async onFreshHead<T>(
		branch: string,
		work: (retrying: boolean) => Promise<T>,
	): Promise<T> {
		for (let attempt = 0; ; attempt++) {
			try {
				return await work(attempt > 0)
			} catch (error) {
				if (!(error instanceof StaleHeadError)) throw error
				if (attempt === STALE_HEAD_RETRIES) throw headKeptMoving(error)
				await this.adoptOrphans(branch)
			}
		}
	}

	// Shared steps

	/** Writes a Version of the Draft. When nothing changed since the newest one,
	 * `refuse` throws and `skip` answers with the newest. */
	private async saveDraft(
		asked: SaveVersionRequest,
		whenUnchanged: 'refuse' | 'skip',
	): Promise<{ version: Version; snapshot: Snapshot; saved: boolean }> {
		const newest = this.newestDraftVersion()
		const snapshot = this.draftSnapshot()

		if (newest !== null && sameJson(snapshot, await this.snapshotOf(newest.oid))) {
			if (whenUnchanged === 'skip') return { version: newest, snapshot, saved: false }
			throw new Error(
				'The Draft has not changed since its newest Version. Change the Draft, then save a Version.',
			)
		}

		const version = await this.writeVersion({
			branch: MAIN,
			parents: newest === null ? [] : [newest.oid],
			snapshot,
			...asked,
			revisionId: null,
		})

		return { version, snapshot, saved: true }
	}

	/** Pushes one commit and caches its files. The caller commits the row. */
	private async writeVersion(input: {
		branch: string
		parents: string[]
		snapshot: Snapshot
		message: string
		author: string
		revisionId: string | null
	}): Promise<Version> {
		const files = snapshotToFiles(input.snapshot)
		const { oid } = await this.host.store().commit({
			branch: input.branch,
			parents: input.parents,
			files,
			message: input.message,
			author: input.author,
		})
		cacheFiles(this.sql, oid, files)

		return {
			oid,
			revisionId: input.revisionId,
			message: input.message,
			author: input.author,
			parentOids: input.parents,
			acceptedRevisionId: null,
			createdAt: Date.now(),
		}
	}

	/** Each distinct oid's snapshot, read at once. */
	private async snapshotsOf(oids: readonly string[]): Promise<Map<string, Snapshot>> {
		const distinct = [...new Set(oids)]
		const snapshots = await Promise.all(distinct.map((oid) => this.snapshotOf(oid)))

		return new Map(distinct.map((oid, index) => [oid, snapshots[index]!]))
	}

	private async snapshotOf(oid: string): Promise<Snapshot> {
		let files = cachedFiles(this.sql, oid)
		if (files === null) {
			files = await this.host.store().readFiles(oid)
			cacheFiles(this.sql, oid, files)
		}

		return snapshotFromFiles(files)
	}

	private move(
		id: unknown,
		guard: (revision: Revision) => string | null,
		change: (revision: Revision, now: number) => Revision,
	): Promise<Revision> {
		const revisionId = idSchema.parse(id)

		return this.serial(async () => {
			const revision = this.revision(revisionId)
			refuse(guard(revision))
			const now = Date.now()
			const moved = { ...change(revision, now), updatedAt: now }
			await this.host.commit([revisionBatch('update', moved)])

			return moved
		})
	}

	private moveComment(
		id: unknown,
		guard: (comment: Comment) => string | null,
		change: (comment: Comment, now: number) => Comment,
	): Promise<Comment> {
		const commentId = idSchema.parse(id)

		return this.serial(async () => {
			const comment = this.findComment(commentId)
			if (comment === null) throw new Error(`No Comment carries the id ${commentId}.`)
			refuse(cannotComment(this.revision(comment.revisionId)))
			refuse(guard(comment))

			const moved = change(comment, Date.now())
			await this.host.commit([commentBatch('update', moved)])

			return moved
		})
	}

	// Reads

	private revision(id: unknown): Revision {
		const revisionId = idSchema.parse(id)
		const found = this.findRevision(revisionId)
		if (found === null) throw new Error(`No Revision carries the id ${revisionId}.`)

		return found
	}

	private findRevision(id: string): Revision | null {
		const [row] = this.rows<RevisionRow>(`SELECT * FROM revision WHERE id = ?`, id)

		return row === undefined ? null : toRevision(row)
	}

	/** The Revision whose newest Version is `oid` and that is not Accepted yet. */
	private revisionAtHead(oid: string): Revision | null {
		const [row] = this.rows<RevisionRow>(
			`SELECT * FROM revision WHERE head_oid = ? AND state != 'accepted'`,
			oid,
		)

		return row === undefined ? null : toRevision(row)
	}

	private findVersion(oid: string): Version | null {
		const [row] = this.rows<VersionRow>(`SELECT * FROM version WHERE oid = ?`, oid)

		return row === undefined ? null : toVersion(row)
	}

	/** The head of `main` as this table knows it. */
	private newestDraftVersion(): Version | null {
		const [row] = this.rows<VersionRow>(
			`SELECT * FROM version WHERE revision_id IS NULL ORDER BY seq DESC LIMIT 1`,
		)

		return row === undefined ? null : toVersion(row)
	}

	private findComment(id: string): Comment | null {
		const [row] = this.rows<CommentRow>(`SELECT * FROM comment WHERE id = ?`, id)

		return row === undefined ? null : toComment(row)
	}

	private commentsOf(revisionId: string): Comment[] {
		return this.rows<CommentRow>(
			`SELECT * FROM comment WHERE revision_id = ? ORDER BY seq`,
			revisionId,
		).map(toComment)
	}

	private draftSnapshot(): Snapshot {
		return snapshotFromBlocks(this.draftRows(), this.host.references())
	}

	private draftRows(): BlockRow[] {
		return readDraftBlocks(this.sql)
	}

	private revisionBlocks(revisionId: string): BlockRow[] {
		return this.rows<BlockDbRow>(
			`SELECT id, ord, json, updated_at FROM revision_block WHERE revision_id = ? ORDER BY ord`,
			revisionId,
		).map(toBlock)
	}

	private putRevisionBlock(revisionId: string, block: BlockRow, savedAt: number): void {
		this.sql.exec(
			`INSERT INTO revision_block (revision_id, id, ord, json, updated_at)
			VALUES (?, ?, ?, ?, ?)
			ON CONFLICT (revision_id, id) DO UPDATE SET
				ord = excluded.ord,
				json = excluded.json,
				updated_at = excluded.updated_at`,
			revisionId,
			block.id,
			block.ord,
			JSON.stringify(block.json),
			savedAt,
		)
	}

	/** Casts each row to `T` unchecked, which holds as long as this module stays the
	 * only writer of these tables. */
	private rows<T>(query: string, ...bindings: (string | number | null)[]): T[] {
		return this.sql.exec(query, ...bindings).toArray() as unknown as T[]
	}
}

/** Throws a guard's sentence, when it has one. */
function refuse(reason: string | null): void {
	if (reason !== null) throw new Error(reason)
}

/** A Revision's Versions compare by their Blocks alone, because a Revision cannot
 * change a Reference. */
function sameBlocks(left: Snapshot, right: Snapshot): boolean {
	return sameJson(
		{ order: left.order, blocks: left.blocks },
		{ order: right.order, blocks: right.blocks },
	)
}

function headKeptMoving(error: StaleHeadError): Error {
	return new Error(
		'Another save kept landing first, so this one was not written. Try again.',
		{
			cause: error,
		},
	)
}

function versionBatch(...versions: Version[]): WriteBatch {
	return {
		channel: 'version',
		ops: versions.map((version) => ({ type: 'insert', value: fromVersion(version) })),
	}
}

function revisionBatch(type: 'insert' | 'update', revision: Revision): WriteBatch {
	return { channel: 'revision', ops: [{ type, value: fromRevision(revision) }] }
}

function commentBatch(type: 'insert' | 'update', comment: Comment): WriteBatch {
	return { channel: 'comment', ops: [{ type, value: fromComment(comment) }] }
}
