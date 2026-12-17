import { describe, expect, it } from 'vitest'

import type { ArticleAgent } from '../../src/server/article-agent'
import { draftDelta } from '../../src/server/revisions/landing'
import type { CommitInput, VersionStore } from '../../src/server/versions/store'
import type { BlockRow } from '../../src/shared/draft'
import { snapshotFromBlocks } from '../../src/shared/version'
import { type Article, openArticle, paragraph, textOf } from './revisions-client'
import { inAgent } from './scripted'

/**
 * How an Accepted merge lands in the Draft — `docs/revisions.md`, "Accepting", step
 * 4: typing that lands during or after the merge is kept, and so is every `ord`.
 */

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

/** A submitted Revision that rewrites `b2` and adds `b3`, on a Draft of `b1` and `b2`
 * at ords 0.5 and 7. */
async function revisionOnFractionalDraft(article: Article) {
	await article.saveBlocks([paragraph('b1', 0.5, 'One.'), paragraph('b2', 7, 'Two.')])
	await article.saveVersion('First')
	const revision = await article.startRevision()
	await article.saveRevisionBlocks(revision.id, [
		paragraph('b2', 2, 'Two, tightened.'),
		paragraph('b3', 3, 'Three.'),
	])
	await article.saveRevisionVersion(revision.id)
	return article.submit(revision.id)
}

const byId = (rows: BlockRow[]) => Object.fromEntries(rows.map((row) => [row.id, row]))

describe('landing a merge', { timeout: 60_000 }, () => {
	it('keeps the ord of every Block it does not move', async () => {
		const article = await openArticle()
		const revision = await revisionOnFractionalDraft(article)

		await article.accept(revision.id)

		const rows = byId(await article.listBlocks())
		expect(rows.b1!.ord).toBe(0.5)
		expect(rows.b2!.ord).toBe(7)
		expect(rows.b3!.ord).toBeGreaterThan(7)
		expect(textOf(rows.b2!.json)).toBe('Two, tightened.')
	})

	it('keeps an autosave that lands while the merge is pushed', async () => {
		const article = await openArticle()
		const revision = await revisionOnFractionalDraft(article)

		// The Draft Panel saves during the push, outside the git queue, and gets its
		// acknowledgement.
		await wrapStore(article, (store, agent) => ({
			async commit(input) {
				if (isMerge(input)) {
					agent.saveBlocks({
						blocks: [
							paragraph('b1', 0.5, 'One, typed during Accept.'),
							paragraph('b2', 7, 'Two, typed during Accept.'),
							paragraph('b9', 9, 'Nine, new.'),
						],
						removed: [],
					})
				}
				return store.commit(input)
			},
		}))

		const accepted = await article.accept(revision.id)

		// `b1` and `b9` only the writer touched. `b2` both touched, and the writer's
		// newer text wins in the Draft while the merge Version keeps the merged text.
		expect(await article.draftTexts()).toEqual([
			'One, typed during Accept.',
			'Two, typed during Accept.',
			'Three.',
			'Nine, new.',
		])
		const merge = await article.readVersion(accepted.mergedOid!)
		expect(textOf(merge.blocks.b2!)).toBe('Two, tightened.')
		expect((await article.preview(revision.id)).draftUnsaved).toBe(true)
	})

	it('keeps what was written after a lost Accept when it recovers', async () => {
		const article = await openArticle()
		const revision = await revisionOnFractionalDraft(article)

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

		// The writer keeps working before anyone retries.
		await article.saveBlocks([
			paragraph('b1', 0.5, 'One, written later.'),
			paragraph('b8', 8, 'Eight, written later.'),
		])

		const accepted = await article.accept(revision.id)

		expect(accepted.state).toBe('accepted')
		expect(await article.draftTexts()).toEqual([
			'One, written later.',
			'Two, tightened.',
			'Three.',
			'Eight, written later.',
		])
	})

	it('does not land a merge twice when only its rows were lost', async () => {
		const article = await openArticle()
		const revision = await revisionOnFractionalDraft(article)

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
		expect(await article.draftTexts()).toEqual(['One.', 'Two, tightened.', 'Three.'])

		// The writer deletes the paragraph the Revision added before anyone retries.
		await article.saveBlocks([], ['b3'])

		const accepted = await article.accept(revision.id)

		expect(accepted.state).toBe('accepted')
		expect(await article.draftTexts()).toEqual(['One.', 'Two, tightened.'])
	})

	it('records a recovered Version after the Version it follows', async () => {
		const article = await openArticle()
		await article.saveBlocks([paragraph('b1', 1, 'One.')])
		const first = await article.saveVersion('First')
		// A row saved late in a second sorts after a commit stamped with that whole
		// second, so this puts the parent in the commit's future.
		const later = Date.now() + 5_000
		await article.rows(
			'UPDATE version SET created_at = ? WHERE oid = ?',
			later,
			first.oid,
		)

		let failed = false
		await wrapStore(article, (store) => ({
			async commit(input) {
				const written = await store.commit(input)
				if (!failed) {
					failed = true
					throw new Error('Lost after the push.')
				}
				return written
			},
		}))
		await article.saveBlocks([paragraph('b1', 1, 'One, changed.')])
		await expect(article.saveVersion('Second')).rejects.toThrow('Lost after the push.')
		// The next save meets the lost push as a moved head, and records it.
		await article.saveBlocks([paragraph('b1', 1, 'One, changed again.')])
		await article.saveVersion('Third')

		const rows = await article.rows<{ message: string; created_at: number }>(
			'SELECT message, created_at FROM version ORDER BY seq',
		)
		expect(rows.map((row) => row.message)).toEqual(['First', 'Second', 'Third'])
		expect(rows[1]!.created_at).toBeGreaterThan(rows[0]!.created_at)
	})
})

describe('draftDelta', () => {
	const live = [paragraph('a', 1, 'A.'), paragraph('b', 2, 'B.'), paragraph('c', 3, 'C.')]

	it('writes only what changed, and places an added Block between its neighbours', () => {
		const target = snapshotFromBlocks(
			[
				paragraph('a', 1, 'A.'),
				paragraph('n', 1.5, 'New.'),
				paragraph('b', 2, 'B, changed.'),
			],
			[],
		)

		const delta = draftDelta(live, target)

		expect(delta.removed).toEqual(['c'])
		expect(delta.upserts.map((row) => [row.id, row.ord])).toEqual([
			['n', 1.5],
			['b', 2],
		])
	})

	it('moves a Block to the top without renumbering the Blocks it passed', () => {
		const four = [...live, paragraph('d', 4, 'D.')]
		const target = snapshotFromBlocks(
			[four[3]!, ...four.slice(0, 3)].map((row, index) => ({ ...row, ord: index })),
			[],
		)

		const delta = draftDelta(four, target)

		expect(delta.upserts.map((row) => [row.id, row.ord])).toEqual([['d', 0.5]])
		expect(delta.removed).toEqual([])
	})

	it('keeps the longest run in order when Blocks swap places', () => {
		const target = snapshotFromBlocks(
			[live[0]!, live[2]!, live[1]!].map((row, index) => ({ ...row, ord: index })),
			[],
		)

		const delta = draftDelta(live, target)

		// `a` and one of `b` or `c` keep their ords; only the other moves.
		expect(delta.upserts).toHaveLength(1)
	})

	it('renumbers every row once a gap can take no more midpoints', () => {
		const tight = [paragraph('a', 1, 'A.'), paragraph('b', 1 + Number.EPSILON, 'B.')]
		const target = snapshotFromBlocks(
			[tight[0]!, paragraph('n', 0, 'New.'), tight[1]!].map((row, index) => ({
				...row,
				ord: index,
			})),
			[],
		)

		const delta = draftDelta(tight, target)

		// `a` keeps 1 after renumbering, so it needs no write.
		expect(delta.upserts.map((row) => [row.id, row.ord])).toEqual([
			['n', 2],
			['b', 3],
		])
	})
})
