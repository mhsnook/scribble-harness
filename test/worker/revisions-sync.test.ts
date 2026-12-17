import { env, evictDurableObject } from 'cloudflare:test'
import { describe, expect, it } from 'vitest'

import type { CommentRow, RevisionRow, VersionRow } from '../../src/shared/revision-sync'
import { openArticle, paragraph, submittedRevision, textOf } from './revisions-client'
import { openSyncSocket, postWrite } from './sync-socket'

/**
 * The `version`, `revision` and `comment` collections on the Article Agent's sync
 * socket — `docs/sync.md` — and the tables across a second wake.
 */

describe('the revision collections', { timeout: 60_000 }, () => {
	it('arrive empty on a fresh subscriber, then carry each write', async () => {
		const article = await openArticle()
		const reader = await openSyncSocket(article.name)

		for (const channel of ['version', 'revision', 'comment']) {
			expect(await reader.next(channel)).toMatchObject({ reset: true, ops: [] })
		}

		await article.saveBlocks([paragraph('b1', 1, 'One.')])
		const version = await article.saveVersion('First', 'Ana')
		const saved = await reader.next('version')
		expect(saved.ops).toEqual([
			{ type: 'insert', value: expect.objectContaining({ oid: version.oid, seq: 1 }) },
		])
		expect((saved.ops[0]!.value as VersionRow).parent_oids).toBe('[]')

		const revision = await article.startRevision()
		const started = await reader.next('revision')
		expect(started.ops[0]).toMatchObject({
			type: 'insert',
			value: {
				id: revision.id,
				state: 'drafting',
				base_oid: version.oid,
				head_oid: null,
			},
		})

		const comment = await article.addComment(revision.id, {
			anchor: { kind: 'blocks', blockIds: ['b1'] },
		})
		const commented = await reader.next('comment')
		const row = commented.ops[0]!.value as CommentRow
		expect(row).toMatchObject({ id: comment.id, state: 'open', version_oid: version.oid })
		expect(JSON.parse(row.anchor)).toEqual({ kind: 'blocks', blockIds: ['b1'] })

		const { strays } = await reader.settled()
		expect(strays).toEqual([])
	})

	it('sends the merge Version and the Accepted Revision in one commit', async () => {
		const article = await openArticle()
		const { revision } = await submittedRevision(article)
		const reader = await openSyncSocket(article.name)
		const before = (await reader.settled()).batches.length

		const accepted = await article.accept(revision.id)

		const { batches } = await reader.settled()
		const arrived = batches.slice(before)
		expect(arrived.map((batch) => batch.channel)).toEqual(['version', 'revision'])
		// One commit is one transaction, which gives each channel's batch the next
		// cursor with nothing between them.
		expect(arrived[1]!.seq).toBe(Number(arrived[0]!.seq) + 1)
		expect(arrived[0]!.ops[0]!.value).toMatchObject({ oid: accepted.mergedOid })
		expect(arrived[1]!.ops[0]!.value as RevisionRow).toMatchObject({
			state: 'accepted',
			merged_oid: accepted.mergedOid,
		})
	})

	it('refuses a client write to them', async () => {
		const article = await openArticle()

		for (const channel of ['version', 'revision', 'comment']) {
			const response = await postWrite(article.name, [
				{ channel, ops: [{ type: 'insert', value: { id: 'forged' } }] },
			])
			expect(response.status).toBe(403)
		}
	})
})

describe('a second wake', { timeout: 60_000 }, () => {
	it('keeps the tables, and carries on from them', async () => {
		const article = await openArticle()
		const { head, revision } = await submittedRevision(article)

		await evictDurableObject(
			env.ArticleAgent.get(env.ArticleAgent.idFromName(article.name)),
		)

		// `onStart` runs again on the wake, so its DDL has to be idempotent.
		const woken = await openArticle(article.name)
		const blocks = await woken.listRevisionBlocks(revision.id)
		expect(blocks.map((row) => textOf(row.json))).toEqual(['One.', 'Two, tightened.'])
		expect((await woken.readVersion(head.oid)).order).toEqual(['b1', 'b2'])

		const accepted = await woken.accept(revision.id)
		expect(accepted.state).toBe('accepted')

		const reader = await openSyncSocket(article.name)
		const revisions = await reader.next('revision')
		expect(revisions.ops.map((op) => (op.value as RevisionRow).state)).toEqual([
			'accepted',
		])
		const versions = await reader.next('version')
		// The first Version, the Revision's one, and the merge.
		expect(versions.ops).toHaveLength(3)
	})
})
