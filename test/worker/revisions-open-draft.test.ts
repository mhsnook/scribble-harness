import { describe, expect, it } from 'vitest'

import type { CommitInput } from '../../src/server/versions/store'
import type { OpenedDraft } from '../../src/shared/revisions-rpc'
import { openArticle, paragraph, submittedRevision, textOf } from './revisions-client'
import { inAgent } from './scripted'

/**
 * `openDraft` — the Draft's Blocks with the Accepts already written into them, read
 * in one step. A Draft Panel halts when the `version` collection holds a Version
 * with `acceptedRevisionId` whose oid `landedOids` lacks; these tests check that
 * rule at each moment an Accept can be read.
 */

const isMerge = (input: CommitInput) => input.parents.length === 2

const textsOf = (opened: OpenedDraft) => opened.blocks.map((row) => textOf(row.json))

describe('openDraft', { timeout: 60_000 }, () => {
	it('answers the Blocks in reading order and no Accept on a fresh Draft', async () => {
		const article = await openArticle()
		await article.saveBlocks([paragraph('b2', 2, 'Two.'), paragraph('b1', 1, 'One.')])

		const opened = await article.openDraft()

		expect(opened.blocks.map((row) => row.id)).toEqual(['b1', 'b2'])
		expect(opened.landedOids).toEqual([])
	})

	it('names the Accept once its merge is written into the Blocks', async () => {
		const article = await openArticle()
		const { revision } = await submittedRevision(article)

		const accepted = await article.accept(revision.id)

		const opened = await article.openDraft()
		expect(opened.landedOids).toEqual([accepted.mergedOid])
		expect(textsOf(opened)).toEqual(['One.', 'Two, tightened.'])
	})

	it('lacks the Accept when read before the landing, so the Panel halts', async () => {
		const article = await openArticle()
		const { revision } = await submittedRevision(article)

		let before: OpenedDraft | null = null
		await inAgent(article.name, (agent) => {
			const real = agent.versionStore.bind(agent)
			agent.versionStore = () => {
				const store = real()
				return {
					...store,
					async commit(input) {
						const written = await store.commit(input)
						if (isMerge(input)) before = await agent.openDraft()
						return written
					},
				}
			}
		})

		const accepted = await article.accept(revision.id)

		// The pushed merge's row arrives later and names its Revision, and this read
		// lacks it: the old Blocks, so the Panel must halt.
		expect(before!.landedOids).not.toContain(accepted.mergedOid)
		expect(textsOf(before!)).toEqual(['One.', 'Two.'])
		const [row] = await article.rows<{ accepted_revision_id: string }>(
			'SELECT accepted_revision_id FROM version WHERE oid = ?',
			accepted.mergedOid!,
		)
		expect(row?.accepted_revision_id).toBe(revision.id)
	})

	it('holds the Accept when read between the landing and the rows, so the Panel goes on', async () => {
		const article = await openArticle()
		const { revision } = await submittedRevision(article)

		let between: OpenedDraft | null = null
		await inAgent(article.name, (agent) => {
			const real = agent.db.commit.bind(agent.db)
			agent.db.commit = async (batches, identity) => {
				const accepting = batches.some(
					(batch) =>
						batch.channel === 'revision' &&
						batch.ops.some((op) => (op.value as { state?: string }).state === 'accepted'),
				)
				if (accepting) between = await agent.openDraft()
				return real(batches, identity)
			}
		})

		const accepted = await article.accept(revision.id)

		// The row arrives after this read, and the read already holds the merged
		// Blocks, so the Panel must not halt.
		expect(between!.landedOids).toEqual([accepted.mergedOid])
		expect(textsOf(between!)).toEqual(['One.', 'Two, tightened.'])
	})
})
