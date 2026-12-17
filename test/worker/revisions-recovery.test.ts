import { describe, expect, it } from 'vitest'

import type { ArticleAgent } from '../../src/server/article-agent'
import { splitText } from '../../src/server/revisions/version-cache'
import {
	type CommitInput,
	StaleHeadError,
	type VersionStore,
} from '../../src/server/versions/store'
import { snapshotToFiles } from '../../src/shared/version'
import {
	type Article,
	openArticle,
	paragraph,
	submittedRevision,
} from './revisions-client'
import { inAgent } from './scripted'

/**
 * What Accepting does when a push meets a moved head or a step after the push
 * fails, and how a Version is read when its cached copy is gone —
 * `docs/revisions.md`, "Accepting" and "Where each thing lives".
 */

/** Wraps the Article Agent's store, so a test can act around a push or count
 * reads. The wrapper lasts as long as the Agent instance does. */
function wrapStore(
	article: Article,
	wrap: (store: VersionStore, agent: ArticleAgent) => Partial<VersionStore>,
): Promise<void> {
	return inAgent(article.name, (agent) => {
		const real = agent.versionStore.bind(agent)
		agent.versionStore = () => {
			const store = real()
			return { ...store, ...wrap(store, agent) }
		}
	})
}

const isMerge = (input: CommitInput) => input.parents.length === 2

/** Every commit on `main`, newest first, along first parents. */
async function mainHistory(article: Article): Promise<string[][]> {
	const history: string[][] = []
	let oid = await article.git.head('main')
	while (oid !== null) {
		const commit = await article.git.readCommit(oid)
		history.push(commit!.parents)
		oid = commit!.parents[0] ?? null
	}
	return history
}

describe('a stale head during Accept', { timeout: 60_000 }, () => {
	it('records the commit that moved main, and Accepts on top of it', async () => {
		const article = await openArticle()
		const { first, head, revision } = await submittedRevision(article)

		// Another writer saves a Version of the Draft between Accept's read of the
		// head and its push of the merge.
		const files = snapshotToFiles(await article.readVersion(first.oid))
		let elsewhere: string | null = null
		await wrapStore(article, (store) => ({
			async commit(input) {
				if (isMerge(input) && elsewhere === null) {
					elsewhere = (
						await store.commit({
							branch: 'main',
							parents: [first.oid],
							files,
							message: 'Saved in another tab',
							author: 'Cy',
						})
					).oid
				}
				return store.commit(input)
			},
		}))

		const accepted = await article.accept(revision.id)

		expect(elsewhere).not.toBeNull()
		const merge = await article.git.readCommit(accepted.mergedOid!)
		expect(merge?.parents).toEqual([elsewhere, head.oid])
		expect(await mainHistory(article)).toHaveLength(3)

		const [adopted] = await article.rows<{ message: string; author: string }>(
			'SELECT message, author FROM version WHERE oid = ?',
			elsewhere!,
		)
		expect(adopted).toEqual({ message: 'Saved in another tab', author: 'Cy' })
		expect(await article.draftTexts()).toEqual(['One.', 'Two, tightened.'])
	})

	it('gives up after a bounded number of tries, in a sentence', async () => {
		const article = await openArticle()
		const { revision } = await submittedRevision(article)

		await wrapStore(article, (store) => ({
			async commit(input) {
				if (isMerge(input)) {
					throw new StaleHeadError('main', input.parents[0]!, input.parents[0]!)
				}
				return store.commit(input)
			},
		}))

		await expect(article.accept(revision.id)).rejects.toThrow(
			'Another save kept landing first, so this one was not written. Try again.',
		)
		expect((await article.preview(revision.id)).blockers).toEqual([])
	})
})

describe('a stale head during submit', { timeout: 60_000 }, () => {
	it('records the commit that moved the branch, and saves what was typed on top of it', async () => {
		const article = await openArticle()
		await article.saveBlocks([paragraph('b1', 1, 'One.')])
		const revision = await article.startRevision()
		await article.saveRevisionBlocks(revision.id, [paragraph('b1', 1, 'One, revised.')])
		const head = await article.saveRevisionVersion(revision.id)
		await article.saveRevisionBlocks(revision.id, [
			paragraph('b1', 1, 'One, typed late.'),
		])

		// Another commit lands on the Revision's branch between submit's read of the
		// head and its push.
		const files = snapshotToFiles(await article.readVersion(head.oid))
		let elsewhere: string | null = null
		await wrapStore(article, (store) => ({
			async commit(input) {
				if (input.branch === revision.id && elsewhere === null) {
					elsewhere = (
						await store.commit({
							branch: revision.id,
							parents: [head.oid],
							files,
							message: 'Saved in another tab',
							author: 'Cy',
						})
					).oid
				}
				return store.commit(input)
			},
		}))

		const submitted = await article.submit(revision.id)

		expect(submitted.state).toBe('submitted')
		expect((await article.git.readCommit(submitted.headOid!))?.parents).toEqual([
			elsewhere,
		])
		const typed = await article.readVersion(submitted.headOid!)
		expect(typed.blocks.b1).toEqual(paragraph('b1', 1, 'One, typed late.').json)
	})
})

describe('writing while a submit is in flight', { timeout: 60_000 }, () => {
	it('puts a save that lands during the push into the submitted head', async () => {
		const article = await openArticle()
		await article.saveBlocks([paragraph('b1', 1, 'One.')])
		const revision = await article.startRevision()
		await article.saveRevisionBlocks(revision.id, [paragraph('b1', 1, 'One, revised.')])
		await article.saveRevisionVersion(revision.id)
		await article.saveRevisionBlocks(revision.id, [
			paragraph('b1', 1, 'One, typed late.'),
		])

		// Another tab autosaves while submit's push is on the wire.
		let saved = false
		await wrapStore(article, (store, agent) => ({
			async commit(input) {
				const written = await store.commit(input)
				if (input.branch === revision.id && !saved) {
					saved = true
					await agent.saveRevisionBlocks(revision.id, {
						blocks: [paragraph('b1', 1, 'One, typed during the push.')],
						removed: [],
					})
				}
				return written
			},
		}))

		const submitted = await article.submit(revision.id)

		expect(saved).toBe(true)
		const head = await article.readVersion(submitted.headOid!)
		expect(head.blocks.b1).toEqual(paragraph('b1', 1, 'One, typed during the push.').json)
		const [row] = await article.rows<{ head_oid: string }>(
			'SELECT head_oid FROM revision WHERE id = ?',
			revision.id,
		)
		expect(row?.head_oid).toBe(submitted.headOid)
	})

	it('puts a save that lands before the row turns submitted into the submitted head', async () => {
		const article = await openArticle()
		await article.saveBlocks([paragraph('b1', 1, 'One.')])
		const revision = await article.startRevision()
		await article.saveRevisionBlocks(revision.id, [paragraph('b1', 1, 'One, revised.')])

		// The save lands inside the commit that marks the Revision submitted, before
		// its write, while the row still reads drafting.
		let saved = false
		await inAgent(article.name, (agent) => {
			const real = agent.db.commit.bind(agent.db)
			agent.db.commit = async (batches, identity) => {
				const submitting = batches.some(
					(batch) =>
						batch.channel === 'revision' &&
						batch.ops.some(
							(op) => (op.value as { state?: string }).state === 'submitted',
						),
				)
				if (submitting && !saved) {
					saved = true
					await agent.saveRevisionBlocks(revision.id, {
						blocks: [paragraph('b1', 1, 'One, typed at the last moment.')],
						removed: [],
					})
				}
				return real(batches, identity)
			}
		})

		const submitted = await article.submit(revision.id)

		expect(saved).toBe(true)
		const head = await article.readVersion(submitted.headOid!)
		expect(head.blocks.b1).toEqual(
			paragraph('b1', 1, 'One, typed at the last moment.').json,
		)
		const [row] = await article.rows<{ head_oid: string; state: string }>(
			'SELECT head_oid, state FROM revision WHERE id = ?',
			revision.id,
		)
		expect(row).toEqual({ head_oid: submitted.headOid, state: 'submitted' })
	})
})

describe('a failure after the merge is pushed', { timeout: 60_000 }, () => {
	it('lands the pushed merge on retry rather than writing a second', async () => {
		const article = await openArticle()
		const { first, head, revision } = await submittedRevision(article)

		// The push lands and the call is lost before anything else runs, as when the
		// Article Agent restarts mid-Accept.
		let failed = false
		await wrapStore(article, (store) => ({
			async commit(input) {
				const written = await store.commit(input)
				if (isMerge(input) && !failed) {
					failed = true
					throw new Error('Lost after the push.')
				}
				return written
			},
		}))

		await expect(article.accept(revision.id)).rejects.toThrow('Lost after the push.')
		const pushed = await article.git.head('main')
		expect(await article.draftTexts()).toEqual(['One.', 'Two.'])

		const accepted = await article.accept(revision.id)

		expect(accepted).toMatchObject({ state: 'accepted', mergedOid: pushed })
		expect(await article.git.head('main')).toBe(pushed)
		// The merge found at the head still names the Revision it Accepted.
		const [adopted] = await article.rows<{ accepted_revision_id: string | null }>(
			'SELECT accepted_revision_id FROM version WHERE oid = ?',
			pushed!,
		)
		expect(adopted?.accepted_revision_id).toBe(revision.id)
		expect(await mainHistory(article)).toEqual([[first.oid, head.oid], []])
		expect(await article.draftTexts()).toEqual(['One.', 'Two, tightened.'])
	})

	it('lands the rows on retry when their commit failed after the Draft was written', async () => {
		const article = await openArticle()
		const { first, head, revision } = await submittedRevision(article)

		await inAgent(article.name, (agent) => {
			const real = agent.db.commit.bind(agent.db)
			let failed = false
			agent.db.commit = async (batches, identity) => {
				const accepting = batches.some(
					(batch) =>
						batch.channel === 'revision' &&
						batch.ops.some((op) => (op.value as { state?: string }).state === 'accepted'),
				)
				if (accepting && !failed) {
					failed = true
					throw new Error('Lost before the rows.')
				}
				return real(batches, identity)
			}
		})

		await expect(article.accept(revision.id)).rejects.toThrow('Lost before the rows.')
		const pushed = await article.git.head('main')

		const accepted = await article.accept(revision.id)

		expect(accepted).toMatchObject({ state: 'accepted', mergedOid: pushed })
		expect(await mainHistory(article)).toEqual([[first.oid, head.oid], []])
		expect(await article.draftTexts()).toEqual(['One.', 'Two, tightened.'])
	})
})

describe('the Version cache', { timeout: 60_000 }, () => {
	it('reads a Version from Artifacts when its cached copy is gone, and caches it again', async () => {
		const article = await openArticle()
		await article.saveBlocks([paragraph('b1', 1, 'One.'), paragraph('b2', 2, 'Two.')])
		const version = await article.saveVersion()

		let reads = 0
		await wrapStore(article, (store) => ({
			readFiles(oid) {
				reads++
				return store.readFiles(oid)
			},
		}))

		const cached = await article.readVersion(version.oid)
		expect(reads).toBe(0)

		await article.rows('DELETE FROM version_files WHERE oid = ?', version.oid)
		expect(await article.readVersion(version.oid)).toEqual(cached)
		expect(reads).toBe(1)

		expect(await article.readVersion(version.oid)).toEqual(cached)
		expect(reads).toBe(1)
	})

	it('splits a Version too large for one row, and reads it back whole', async () => {
		const article = await openArticle()
		// Each Block is 60,000 UTF-16 units, so five of them pass the 256 Ki
		// characters one row holds. The emoji make each part's UTF-8 twice its length.
		const blocks = Array.from({ length: 5 }, (_, index) =>
			paragraph(`b${index}`, index + 1, `${'x'.repeat(index)}${'😀'.repeat(30_000)}`),
		)
		await article.saveBlocks(blocks)
		const version = await article.saveVersion()

		const parts = await article.rows<{ part: number }>(
			'SELECT part FROM version_files WHERE oid = ? ORDER BY part',
			version.oid,
		)
		expect(parts.length).toBeGreaterThan(1)

		const cached = await article.readVersion(version.oid)
		expect(cached.order).toEqual(blocks.map((block) => block.id))
		expect(cached.blocks.b4).toEqual(blocks[4]!.json)

		// Losing one part makes the entry a miss, not a broken read.
		await article.rows(
			'DELETE FROM version_files WHERE oid = ? AND part = 1',
			version.oid,
		)
		expect(await article.readVersion(version.oid)).toEqual(cached)
	})

	it('never cuts a surrogate pair between two parts', () => {
		expect(splitText('a😀b', 2)).toEqual(['a', '😀', 'b'])
		expect(splitText('😀😀', 3)).toEqual(['😀', '😀'])
		expect(splitText('', 4)).toEqual([''])
	})
})
