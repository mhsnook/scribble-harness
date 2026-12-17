import type { DraftStore } from '../../src/client/lib/article'
import type { RevisionsStore } from '../../src/client/revisions/store'
import type { BlockRow, DraftChange } from '../../src/shared/draft'
import {
	acceptBlockers,
	cannotAccept,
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
	openSourceRequests,
	type Revision,
	type Version,
} from '../../src/shared/revision'
import type { RevisionsRpc } from '../../src/shared/revisions-rpc'
import {
	mergeSnapshots,
	sameJson,
	type Snapshot,
	snapshotFromBlocks,
	snapshotToBlocks,
} from '../../src/shared/version'
import type { RevisionsSeed } from './revisions-content'

/**
 * Versions, Revisions and Comments held in memory, behind the same calls the
 * Article Agent answers. The guards, the Redline and the merge are the real
 * shared functions, so a story refuses what the Article Agent would refuse,
 * with the same sentence.
 *
 * Git is a map of snapshots by a made-up oid. Each call answers after `delay`,
 * so a story shows the pending state the way a real round trip would.
 */

export type MemoryRevisionsOptions = {
	/** How long each call takes, in ms. */
	delay?: number
	/** Leaves every list unread, for the Loading state. */
	stall?: boolean
	/** Refuses one call with this sentence, for a story about the failure. */
	refuse?: Partial<Record<keyof RevisionsRpc, string>>
}

export type MemoryRevisions = {
	subscribe: (listener: () => void) => () => void
	getState: () => RevisionsSeed
	rpc: RevisionsRpc
	/** The Draft table, for a story that also shows the Draft Panel. */
	draft: DraftStore
}

function mintOid(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(20))

	return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

export function memoryRevisions(
	seed: RevisionsSeed,
	options: MemoryRevisionsOptions = {},
): MemoryRevisions {
	let state = structuredClone(seed)
	const listeners = new Set<() => void>()
	const delay = options.delay ?? 250

	const set = (next: Partial<RevisionsSeed>) => {
		state = { ...state, ...next }
		for (const listener of listeners) listener()
	}

	/** Answers after the delay, or with the story's refusal. A guard that
	 * refuses throws inside `work`, and its sentence becomes the rejection. */
	const answer = <T>(method: keyof RevisionsRpc, work: () => T): Promise<T> =>
		new Promise((resolve, reject) => {
			setTimeout(() => {
				const refused = options.refuse?.[method]
				if (refused !== undefined) {
					reject(new Error(refused))
					return
				}

				try {
					resolve(work())
				} catch (error) {
					reject(error instanceof Error ? error : new Error(String(error)))
				}
			}, delay)
		})

	const check = (reason: string | null) => {
		if (reason !== null) throw new Error(reason)
	}

	const now = () => Date.now()

	const draftSnapshot = () => snapshotFromBlocks(state.draft, state.references)

	const snapshot = (oid: string): Snapshot => {
		const held = state.snapshots[oid]
		if (held === undefined) throw new Error(`No Version carries the id ${oid}.`)

		return held
	}

	const newestOnMain = (): Version | undefined =>
		state.versions
			.filter((version) => version.revisionId === null)
			.toSorted((a, b) => b.createdAt - a.createdAt)[0]

	const draftUnsaved = () => {
		const newest = newestOnMain()

		return newest === undefined || !sameJson(snapshot(newest.oid), draftSnapshot())
	}

	const findRevision = (id: string): Revision => {
		const held = state.revisions.find((one) => one.id === id)
		if (held === undefined) throw new Error(`No Revision carries the id ${id}.`)

		return held
	}

	const findComment = (id: string): Comment => {
		const held = state.comments.find((one) => one.id === id)
		if (held === undefined) throw new Error(`No Comment carries the id ${id}.`)

		return held
	}

	const putRevision = (next: Revision): Revision => {
		set({ revisions: state.revisions.map((one) => (one.id === next.id ? next : one)) })

		return next
	}

	const putComment = (next: Comment): Comment => {
		set({ comments: state.comments.map((one) => (one.id === next.id ? next : one)) })

		return next
	}

	const record = (
		content: Snapshot,
		fields: Pick<Version, 'revisionId' | 'message' | 'author' | 'parentOids'> &
			Partial<Pick<Version, 'acceptedRevisionId'>>,
	): Version => {
		const version: Version = {
			oid: mintOid(),
			createdAt: now(),
			acceptedRevisionId: null,
			...fields,
		}
		set({
			versions: [...state.versions, version],
			snapshots: { ...state.snapshots, [version.oid]: content },
		})

		return version
	}

	const saveDraftVersion = (message: string, author: string): Version => {
		const parent = newestOnMain()

		return record(draftSnapshot(), {
			revisionId: null,
			message,
			author,
			parentOids: parent === undefined ? [] : [parent.oid],
		})
	}

	const merge = (revision: Revision, picks = {}) =>
		mergeSnapshots(
			{
				base: snapshot(revision.baseOid),
				draft: draftSnapshot(),
				revision: snapshot(revision.headOid ?? revision.baseOid),
			},
			picks,
		)

	const rpc: RevisionsRpc = {
		saveVersion: ({ message, author }) =>
			answer('saveVersion', () => saveDraftVersion(message, author)),

		readVersion: (oid) => answer('readVersion', () => snapshot(oid)),
		readDraft: () =>
			options.stall === true
				? new Promise(() => {})
				: answer('readDraft', () => draftSnapshot()),

		openDraft: () =>
			answer('openDraft', () => ({ blocks: [...state.draft], landedOids: [] })),

		startRevision: ({ title, description, author }) =>
			answer('startRevision', () => {
				const base = draftUnsaved()
					? saveDraftVersion(`Saved before starting “${title}”`, author)
					: (newestOnMain() as Version)
				const at = now()
				const revision: Revision = {
					id: crypto.randomUUID(),
					title,
					...(description === undefined ? {} : { description }),
					author,
					state: 'drafting',
					baseOid: base.oid,
					headOid: null,
					mergedOid: null,
					createdAt: at,
					updatedAt: at,
					submittedAt: null,
					decidedAt: null,
					decidedBy: null,
				}
				set({
					revisions: [...state.revisions, revision],
					revisionBlocks: {
						...state.revisionBlocks,
						[revision.id]: snapshotToBlocks(snapshot(base.oid)),
					},
				})

				return revision
			}),

		editRevision: (id, { title, description }) =>
			answer('editRevision', () => {
				const revision = findRevision(id)
				check(cannotEditRevision(revision))

				const next: Revision = {
					...revision,
					title: title ?? revision.title,
					updatedAt: now(),
				}
				if (description === null) delete next.description
				else if (description !== undefined) next.description = description

				return putRevision(next)
			}),

		listRevisionBlocks: (revisionId) =>
			answer('listRevisionBlocks', () => {
				findRevision(revisionId)

				return [...(state.revisionBlocks[revisionId] ?? [])]
			}),

		saveRevisionBlocks: (revisionId, change: DraftChange) =>
			answer('saveRevisionBlocks', () => {
				check(cannotWrite(findRevision(revisionId)))

				const rows = new Map(
					(state.revisionBlocks[revisionId] ?? []).map((row) => [row.id, row]),
				)
				for (const id of change.removed) rows.delete(id)
				for (const block of change.blocks) rows.set(block.id, block)

				set({
					revisionBlocks: {
						...state.revisionBlocks,
						[revisionId]: [...rows.values()].sort((a, b) => a.ord - b.ord),
					},
				})

				return {
					savedAt: now(),
					written: change.blocks.length,
					removed: change.removed.length,
				}
			}),

		saveRevisionVersion: (revisionId, { message, author }) =>
			answer('saveRevisionVersion', () => {
				const revision = findRevision(revisionId)
				check(cannotWrite(revision))

				const version = record(
					snapshotFromBlocks(state.revisionBlocks[revisionId] ?? [], state.references),
					{
						revisionId,
						message,
						author,
						parentOids: [revision.headOid ?? revision.baseOid],
					},
				)
				putRevision({ ...revision, headOid: version.oid, updatedAt: now() })

				return version
			}),

		// Saves a Version of what was typed since the newest Version first, as the
		// Article Agent does. A story that seeds no Blocks or no parent snapshot for the
		// Revision counts as nothing typed.
		submitRevision: (id) =>
			answer('submitRevision', () => {
				const revision = findRevision(id)
				if (revision.state !== 'drafting') check(cannotSubmit(revision))

				const parent = revision.headOid ?? revision.baseOid
				const rows = state.revisionBlocks[id]
				const before = state.snapshots[parent]
				const typed =
					rows === undefined ? null : snapshotFromBlocks(rows, state.references)
				const unsaved =
					typed !== null &&
					before !== undefined &&
					!sameJson(
						{ order: typed.order, blocks: typed.blocks },
						{ order: before.order, blocks: before.blocks },
					)
				if (!unsaved) check(cannotSubmit(revision))

				const version = unsaved
					? record(typed, {
							revisionId: id,
							message: `Saved before submitting Revision “${revision.title}”`,
							author: revision.author,
							parentOids: [parent],
						})
					: null

				return putRevision({
					...revision,
					headOid: version?.oid ?? revision.headOid,
					state: 'submitted',
					submittedAt: now(),
					updatedAt: now(),
				})
			}),

		withdrawRevision: (id) =>
			answer('withdrawRevision', () => {
				const revision = findRevision(id)
				check(cannotWithdraw(revision))

				return putRevision({
					...revision,
					state: 'drafting',
					submittedAt: null,
					updatedAt: now(),
				})
			}),

		declineRevision: (id, { author }) =>
			answer('declineRevision', () => {
				const revision = findRevision(id)
				check(cannotDecline(revision))

				return putRevision({
					...revision,
					state: 'declined',
					decidedAt: now(),
					decidedBy: author,
					updatedAt: now(),
				})
			}),

		restoreRevision: (id) =>
			answer('restoreRevision', () => {
				const revision = findRevision(id)
				check(cannotRestore(revision))

				return putRevision({
					...revision,
					state: 'drafting',
					submittedAt: null,
					decidedAt: null,
					decidedBy: null,
					updatedAt: now(),
				})
			}),

		previewAccept: (id) =>
			answer('previewAccept', () => {
				const revision = findRevision(id)
				const merged = merge(revision)

				return {
					conflicts: merged.conflicts,
					openSourceRequests: openSourceRequests(id, state.comments),
					draftUnsaved: draftUnsaved(),
					blockers: acceptBlockers(revision, state.comments, merged),
				}
			}),

		acceptRevision: (id, { picks, author }) =>
			answer('acceptRevision', () => {
				const revision = findRevision(id)
				check(cannotAccept(revision))

				if (draftUnsaved()) {
					saveDraftVersion(`Saved before Accepting “${revision.title}”`, author)
				}

				const merged = merge(revision, picks)
				const blocker = acceptBlockers(revision, state.comments, merged)[0]
				if (blocker !== undefined) throw new Error(blocker.reason)
				if (!merged.ok) throw new Error('A Conflict has no pick.')

				const parent = newestOnMain() as Version
				const version = record(merged.snapshot, {
					revisionId: null,
					message: `Accept “${revision.title}”`,
					author,
					parentOids: [parent.oid, revision.headOid as string],
					acceptedRevisionId: revision.id,
				})
				set({ draft: snapshotToBlocks(merged.snapshot) })

				return putRevision({
					...revision,
					state: 'accepted',
					mergedOid: version.oid,
					decidedAt: now(),
					decidedBy: author,
					updatedAt: now(),
				})
			}),

		addComment: (revisionId, { type, anchor, body, author, parentId }) =>
			answer('addComment', () => {
				const revision = findRevision(revisionId)
				check(cannotComment(revision))
				if (parentId !== undefined) {
					check(
						cannotReply(
							state.comments.find((one) => one.id === parentId),
							parentId,
							revisionId,
						),
					)
					if (type === 'source_request') {
						throw new Error(
							'A reply is a plain Comment, so it cannot be a Source request.',
						)
					}
				}

				const comment: Comment = {
					id: crypto.randomUUID(),
					revisionId,
					type,
					anchor,
					body,
					author,
					state: 'open',
					parentId: parentId ?? null,
					referenceId: null,
					versionOid: revision.headOid ?? revision.baseOid,
					createdAt: now(),
					resolvedAt: null,
					resolvedBy: null,
				}
				set({ comments: [...state.comments, comment] })

				return comment
			}),

		resolveComment: (id, { author }) =>
			answer('resolveComment', () => {
				const comment = findComment(id)
				check(cannotComment(findRevision(comment.revisionId)))
				check(cannotResolve(comment, author))

				return putComment({
					...comment,
					state: 'resolved',
					resolvedAt: now(),
					resolvedBy: author,
				})
			}),

		reopenComment: (id) =>
			answer('reopenComment', () => {
				const comment = findComment(id)
				check(cannotComment(findRevision(comment.revisionId)))
				check(cannotReopen(comment))

				return putComment({
					...comment,
					state: 'open',
					referenceId: null,
					resolvedAt: null,
					resolvedBy: null,
				})
			}),

		answerSourceRequest: (id, { referenceId, author }) =>
			answer('answerSourceRequest', () => {
				const comment = findComment(id)
				check(cannotComment(findRevision(comment.revisionId)))
				check(
					cannotAnswer(
						comment,
						referenceId,
						state.references.map((reference) => reference.id),
					),
				)

				return putComment({
					...comment,
					state: 'resolved',
					referenceId,
					resolvedAt: now(),
					resolvedBy: author,
				})
			}),
	}

	const draft: DraftStore = {
		listBlocks: () => Promise.resolve([...state.draft]),
		openDraft: () => Promise.resolve({ blocks: [...state.draft], landedOids: [] }),
		saveBlocks: (change) => {
			const rows = new Map(state.draft.map((row): [string, BlockRow] => [row.id, row]))
			for (const id of change.removed) rows.delete(id)
			for (const block of change.blocks) rows.set(block.id, block)
			set({ draft: [...rows.values()].sort((a, b) => a.ord - b.ord) })

			return Promise.resolve({
				savedAt: now(),
				written: change.blocks.length,
				removed: change.removed.length,
			})
		},
	}

	return {
		subscribe: (listener) => {
			listeners.add(listener)
			return () => listeners.delete(listener)
		},
		getState: () => state,
		rpc,
		draft,
	}
}

/** The seam over a memory, as the screens read it. Build it from the state the
 * memory last published, so the lists change identity only when a write lands. */
export function storeOf(
	memory: MemoryRevisions,
	state: RevisionsSeed,
	options: Pick<MemoryRevisionsOptions, 'stall'> = {},
): RevisionsStore {
	const read = <T>(value: T): T | null => (options.stall === true ? null : value)

	return {
		versions: read(state.versions),
		revisions: read(state.revisions),
		comments: read(state.comments),
		references: read(state.references),
		actions: memory.rpc,
	}
}
