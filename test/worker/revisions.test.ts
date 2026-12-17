import { describe, expect, it } from 'vitest'

import { openArticle, paragraph, submittedRevision, textOf } from './revisions-client'

/**
 * Versions, Revisions and Comments over RPC — `docs/revisions.md`. Every test runs
 * against the local Artifacts simulator.
 */

describe('the loop, end to end', { timeout: 60_000 }, () => {
	it('saves, writes apart, comments, holds for a Source request, and Accepts', async () => {
		const article = await openArticle()
		await article.saveBlocks([paragraph('b1', 1, 'One.'), paragraph('b2', 2, 'Two.')])

		const first = await article.saveVersion('First', 'Ana')
		expect(first).toMatchObject({ revisionId: null, parentOids: [], author: 'Ana' })
		expect(await article.git.head('main')).toBe(first.oid)

		const started = await article.startRevision('Tighten', 'Ben')
		expect(started).toMatchObject({
			state: 'drafting',
			baseOid: first.oid,
			headOid: null,
			mergedOid: null,
		})
		expect((await article.listRevisionBlocks(started.id)).map((row) => row.id)).toEqual([
			'b1',
			'b2',
		])

		await article.saveRevisionBlocks(started.id, [
			paragraph('b2', 2, 'Two, tightened.'),
			paragraph('b3', 3, 'Three.'),
		])
		// Writing in the Revision leaves the Draft alone.
		expect(await article.draftTexts()).toEqual(['One.', 'Two.'])

		const head = await article.saveRevisionVersion(started.id, 'Tighten two', 'Ben')
		expect(head).toMatchObject({ revisionId: started.id, parentOids: [first.oid] })
		expect(await article.git.head(started.id)).toBe(head.oid)
		expect(await article.git.head('main')).toBe(first.oid)

		const submitted = await article.submit(started.id)
		expect(submitted).toMatchObject({ state: 'submitted', headOid: head.oid })

		const asked = await article.addComment(started.id, {
			type: 'source_request',
			anchor: { kind: 'blocks', blockIds: ['b3'] },
			body: 'What says three?',
			author: 'Ana',
		})
		expect(asked).toMatchObject({ state: 'open', versionOid: head.oid, parentId: null })

		const preview = await article.preview(started.id)
		expect(preview.conflicts).toEqual([])
		expect(preview.draftUnsaved).toBe(false)
		expect(preview.openSourceRequests.map((comment) => comment.id)).toEqual([asked.id])
		expect(preview.blockers.map((blocker) => blocker.kind)).toEqual(['source_request'])

		await expect(article.accept(started.id)).rejects.toThrow(
			'A Source request from Ana is open. Answer it with a Reference, or ask them to withdraw it.',
		)

		const answered = await article.answer(asked.id, 'r1', 'Ben')
		expect(answered).toMatchObject({
			state: 'resolved',
			referenceId: 'r1',
			resolvedBy: 'Ben',
		})

		const before = await article.listBlocks()
		const accepted = await article.accept(started.id, {}, 'Ana')
		expect(accepted).toMatchObject({ state: 'accepted', decidedBy: 'Ana' })
		expect(accepted.mergedOid).not.toBeNull()

		// The merge commit sits on `main` with both heads as parents.
		expect(await article.git.head('main')).toBe(accepted.mergedOid)
		const merge = await article.git.readCommit(accepted.mergedOid!)
		expect(merge?.parents).toEqual([first.oid, head.oid])

		// The Draft holds the merged text, and every Block kept its id.
		const after = await article.listBlocks()
		expect(after.map((row) => row.id)).toEqual(['b1', 'b2', 'b3'])
		expect(after.map((row) => textOf(row.json))).toEqual([
			'One.',
			'Two, tightened.',
			'Three.',
		])
		expect(after.slice(0, 2).map((row) => row.id)).toEqual(before.map((row) => row.id))

		const version = await article.readVersion(accepted.mergedOid!)
		expect(version.order).toEqual(['b1', 'b2', 'b3'])
		expect(Object.keys(version.references)).toEqual(['r1', 'r2'])

		expect(await article.readDraft()).toEqual(version)

		const [row] = await article.rows<{
			parent_oids: string
			revision_id: string | null
			accepted_revision_id: string | null
		}>(
			'SELECT parent_oids, revision_id, accepted_revision_id FROM version WHERE oid = ?',
			accepted.mergedOid!,
		)
		expect(row).toEqual({
			parent_oids: JSON.stringify([first.oid, head.oid]),
			revision_id: null,
			accepted_revision_id: started.id,
		})
		const named = await article.rows(
			'SELECT oid FROM version WHERE accepted_revision_id IS NOT NULL',
		)
		expect(named).toHaveLength(1)
	})
})

describe('a Conflict', { timeout: 60_000 }, () => {
	it('is refused without a pick, saves no Version, and is applied with one', async () => {
		const article = await openArticle()
		await article.saveBlocks([paragraph('b1', 1, 'One.'), paragraph('b2', 2, 'Two.')])
		const first = await article.saveVersion()
		const revision = await article.startRevision()
		await article.saveRevisionBlocks(revision.id, [paragraph('b1', 1, 'One, revised.')])
		await article.saveRevisionVersion(revision.id)
		await article.submit(revision.id)

		// The Draft moves on after the Revision started.
		await article.saveBlocks([paragraph('b1', 1, 'One, drafted.')])

		const preview = await article.preview(revision.id)
		expect(preview.draftUnsaved).toBe(true)
		expect(preview.conflicts).toMatchObject([
			{ blockId: 'b1', kind: 'changed-on-both', pick: null },
		])
		expect(preview.blockers.map((blocker) => blocker.kind)).toEqual(['conflict'])

		await expect(article.accept(revision.id)).rejects.toThrow(
			'The Draft and this Revision both changed a paragraph. Pick which one to keep.',
		)
		expect(await article.git.head('main')).toBe(first.oid)

		const accepted = await article.accept(revision.id, { b1: 'revision' })
		expect(await article.draftTexts()).toEqual(['One, revised.', 'Two.'])

		// Step 1 saved the Draft's unsaved change first, and the merge sits on it.
		const merge = await article.git.readCommit(accepted.mergedOid!)
		const saved = merge!.parents[0]!
		expect(saved).not.toBe(first.oid)
		expect(textOf((await article.readVersion(saved)).blocks.b1!)).toBe('One, drafted.')
	})

	it('keeps the Draft side when that is the pick', async () => {
		const article = await openArticle()
		await article.saveBlocks([paragraph('b1', 1, 'One.')])
		await article.saveVersion()
		const revision = await article.startRevision()
		await article.saveRevisionBlocks(revision.id, [paragraph('b1', 1, 'One, revised.')])
		await article.saveRevisionVersion(revision.id)
		await article.submit(revision.id)
		await article.saveBlocks([paragraph('b1', 1, 'One, drafted.')])

		await article.accept(revision.id, { b1: 'draft' })
		expect(await article.draftTexts()).toEqual(['One, drafted.'])
	})
})

describe('the Revision states', { timeout: 60_000 }, () => {
	it('declines and restores', async () => {
		const article = await openArticle()
		const { revision } = await submittedRevision(article)

		const declined = await article.decline(revision.id, 'Ana')
		expect(declined).toMatchObject({ state: 'declined', decidedBy: 'Ana' })
		expect(declined.decidedAt).not.toBeNull()
		await expect(article.saveRevisionBlocks(revision.id, [])).rejects.toThrow(
			'Revision “Tighten the opening” is Declined. Restore it to keep writing.',
		)
		await expect(article.decline(revision.id)).rejects.toThrow(
			'Revision “Tighten the opening” is Declined already.',
		)

		const restored = await article.restore(revision.id)
		expect(restored).toMatchObject({
			state: 'drafting',
			decidedAt: null,
			decidedBy: null,
			submittedAt: null,
		})
		// Declining changed nothing in the Draft.
		expect(await article.draftTexts()).toEqual(['One.', 'Two.'])
	})

	it('withdraws a submitted Revision so its author can keep writing', async () => {
		const article = await openArticle()
		const { revision } = await submittedRevision(article)

		const withdrawn = await article.withdraw(revision.id)
		expect(withdrawn).toMatchObject({ state: 'drafting', submittedAt: null })

		await article.saveRevisionBlocks(revision.id, [paragraph('b2', 2, 'Two, again.')])
		const next = await article.saveRevisionVersion(revision.id)
		expect(next.parentOids).toEqual([revision.headOid])

		await expect(article.withdraw(revision.id)).rejects.toThrow(
			'Revision “Tighten the opening” is drafting, and only a submitted Revision is withdrawn.',
		)
	})

	it('edits the title and clears the description', async () => {
		const article = await openArticle()
		await article.saveBlocks([paragraph('b1', 1, 'One.')])
		const revision = await article.call<{ id: string }>('startRevision', {
			title: 'First title',
			description: 'Why.',
			author: 'Ben',
		})

		const edited = await article.editRevision(revision.id, { title: 'Second title' })
		expect(edited).toMatchObject({ title: 'Second title', description: 'Why.' })

		const cleared = await article.editRevision(revision.id, { description: null })
		expect(cleared.title).toBe('Second title')
		expect(cleared).not.toHaveProperty('description')
	})
})

describe('submitting', { timeout: 60_000 }, () => {
	it('saves what was typed since the newest Version, so the head holds it', async () => {
		const article = await openArticle()
		await article.saveBlocks([paragraph('b1', 1, 'One.')])
		const revision = await article.startRevision('Tighten', 'Ben')
		await article.saveRevisionBlocks(revision.id, [paragraph('b1', 1, 'One, revised.')])
		const saved = await article.saveRevisionVersion(revision.id)
		await article.saveRevisionBlocks(revision.id, [
			paragraph('b1', 1, 'One, typed late.'),
		])

		const submitted = await article.submit(revision.id)

		expect(submitted.headOid).not.toBe(saved.oid)
		const head = await article.readVersion(submitted.headOid!)
		expect(textOf(head.blocks.b1!)).toBe('One, typed late.')
		const [row] = await article.rows<{
			message: string
			author: string
			parent_oids: string
		}>(
			'SELECT message, author, parent_oids FROM version WHERE oid = ?',
			submitted.headOid!,
		)
		expect(row).toEqual({
			message: 'Saved before submitting Revision “Tighten”',
			author: 'Ben',
			parent_oids: JSON.stringify([saved.oid]),
		})
	})

	it('saves a first Version of what was typed when the Revision has none', async () => {
		const article = await openArticle()
		await article.saveBlocks([paragraph('b1', 1, 'One.')])
		const revision = await article.startRevision()
		await article.saveRevisionBlocks(revision.id, [paragraph('b1', 1, 'One, revised.')])

		const submitted = await article.submit(revision.id)

		expect((await article.git.readCommit(submitted.headOid!))?.parents).toEqual([
			revision.baseOid,
		])
	})

	it('saves no Version when nothing was typed since the newest', async () => {
		const article = await openArticle()
		await article.saveBlocks([paragraph('b1', 1, 'One.')])
		const revision = await article.startRevision()
		await article.saveRevisionBlocks(revision.id, [paragraph('b1', 1, 'One, revised.')])
		const saved = await article.saveRevisionVersion(revision.id)
		const before = await article.rows('SELECT oid FROM version')

		const submitted = await article.submit(revision.id)

		expect(submitted.headOid).toBe(saved.oid)
		expect(await article.rows('SELECT oid FROM version')).toHaveLength(before.length)
	})
})

describe('every guard reaches the caller as its sentence', { timeout: 60_000 }, () => {
	it('refuses moves the Revision state does not allow', async () => {
		const article = await openArticle()
		await article.saveBlocks([paragraph('b1', 1, 'One.')])
		const revision = await article.startRevision()

		await expect(article.submit(revision.id)).rejects.toThrow(
			'Revision “Tighten the opening” has no Version yet. Save a Version before submitting it.',
		)
		await expect(article.accept(revision.id)).rejects.toThrow(
			'Revision “Tighten the opening” is drafting, and only a submitted Revision is Accepted.',
		)
		await expect(article.restore(revision.id)).rejects.toThrow(
			'Revision “Tighten the opening” is drafting, and only a Declined Revision is restored.',
		)

		await article.saveRevisionBlocks(revision.id, [paragraph('b1', 1, 'One, revised.')])
		await article.saveRevisionVersion(revision.id)
		await article.submit(revision.id)
		await expect(
			article.saveRevisionBlocks(revision.id, [paragraph('b1', 1, 'Late.')]),
		).rejects.toThrow(
			'Revision “Tighten the opening” is submitted. Withdraw it to keep writing.',
		)
		await expect(article.saveRevisionVersion(revision.id)).rejects.toThrow(
			'Revision “Tighten the opening” is submitted. Withdraw it to keep writing.',
		)
		await expect(article.submit(revision.id)).rejects.toThrow(
			'Revision “Tighten the opening” is submitted, and only a Revision being written is submitted.',
		)

		const comment = await article.addComment(revision.id, {})
		await article.accept(revision.id)

		const final = 'Revision “Tighten the opening” is Accepted, which is final.'
		await expect(article.decline(revision.id)).rejects.toThrow(final)
		await expect(article.editRevision(revision.id, { title: 'New' })).rejects.toThrow(
			final,
		)
		await expect(article.saveRevisionBlocks(revision.id, [])).rejects.toThrow(final)
		await expect(article.addComment(revision.id, {})).rejects.toThrow(final)
		await expect(article.resolveComment(comment.id)).rejects.toThrow(final)
		await expect(article.accept(revision.id)).rejects.toThrow(
			'Revision “Tighten the opening” is accepted, and only a submitted Revision is Accepted.',
		)
	})

	it('refuses Comment moves the thread does not allow', async () => {
		const article = await openArticle()
		await article.saveBlocks([paragraph('b1', 1, 'One.')])
		const revision = await article.startRevision()
		const opening = await article.addComment(revision.id, { body: 'Why this order?' })

		const reply = await article.addComment(revision.id, {
			body: 'Chronology.',
			parentId: opening.id,
		})
		expect(reply.parentId).toBe(opening.id)

		await expect(
			article.addComment(revision.id, { body: 'Deeper.', parentId: reply.id }),
		).rejects.toThrow('A reply answers a Comment, and not another reply.')
		await expect(
			article.addComment(revision.id, { body: 'Who?', parentId: 'nobody' }),
		).rejects.toThrow('No Comment carries the id nobody.')
		await expect(
			article.addComment(revision.id, {
				type: 'source_request',
				body: 'Source?',
				parentId: opening.id,
			}),
		).rejects.toThrow('A reply is a plain Comment, so it cannot be a Source request.')

		await expect(article.resolveComment(reply.id)).rejects.toThrow(
			'A reply is resolved with the Comment it answers.',
		)
		await expect(article.reopenComment(opening.id)).rejects.toThrow(
			'This Comment is open already.',
		)
		await expect(article.answer(opening.id, 'r1')).rejects.toThrow(
			'Only a Source request is answered with a Reference.',
		)

		const resolved = await article.resolveComment(opening.id, 'Ben')
		expect(resolved).toMatchObject({ state: 'resolved', resolvedBy: 'Ben' })
		await expect(article.resolveComment(opening.id)).rejects.toThrow(
			'This Comment is resolved already.',
		)
		const reopened = await article.reopenComment(opening.id)
		expect(reopened).toMatchObject({ state: 'open', resolvedAt: null, resolvedBy: null })

		const asked = await article.addComment(revision.id, { type: 'source_request' })
		await expect(article.answer(asked.id, 'r9')).rejects.toThrow(
			'No Reference in the Plan carries the id r9.',
		)
		await expect(article.resolveComment(asked.id, 'Ben')).rejects.toThrow(
			'Only Ana, who asked it, may withdraw this Source request. Anyone may answer it with a Reference.',
		)
		// The asker withdraws it by resolving it with no Reference.
		const withdrawn = await article.resolveComment(asked.id, 'Ana')
		expect(withdrawn).toMatchObject({ state: 'resolved', referenceId: null })
		await expect(article.answer(asked.id, 'r1')).rejects.toThrow(
			'This Source request is resolved already.',
		)
	})

	it('names what it cannot find', async () => {
		const article = await openArticle()

		await expect(article.submit('nobody')).rejects.toThrow(
			'No Revision carries the id nobody.',
		)
		await expect(article.listRevisionBlocks('nobody')).rejects.toThrow(
			'No Revision carries the id nobody.',
		)
		await expect(article.reopenComment('nobody')).rejects.toThrow(
			'No Comment carries the id nobody.',
		)
		await expect(article.readVersion('a'.repeat(40))).rejects.toThrow(
			`No Version carries the oid ${'a'.repeat(40)}.`,
		)
	})

	it('refuses a request that does not parse', async () => {
		const article = await openArticle()

		await expect(
			article.call('saveVersion', { message: ' ', author: 'Ana' }),
		).rejects.toThrow(/message/)
		await expect(article.call('startRevision', { title: 'T' })).rejects.toThrow(/author/)
	})
})

describe('the Draft as it stands', { timeout: 60_000 }, () => {
	it("reads unsaved Blocks and the Plan's References, as a Version of it would hold", async () => {
		const article = await openArticle()
		await article.saveBlocks([paragraph('b2', 2, 'Two.'), paragraph('b1', 1, 'One.')])

		const draft = await article.readDraft()
		expect(draft.order).toEqual(['b1', 'b2'])
		expect(textOf(draft.blocks.b1!)).toBe('One.')
		expect(Object.keys(draft.references)).toEqual(['r1', 'r2'])

		const version = await article.saveVersion()
		expect(await article.readVersion(version.oid)).toEqual(draft)
	})

	it('is empty for an Article nobody has written in', async () => {
		const article = await openArticle()

		expect(await article.readDraft()).toMatchObject({ order: [], blocks: {} })
	})
})

describe('nothing changed', { timeout: 60_000 }, () => {
	it('refuses a Version of a Draft that has not changed', async () => {
		const article = await openArticle()
		await article.saveBlocks([paragraph('b1', 1, 'One.')])
		await article.saveVersion()

		await expect(article.saveVersion()).rejects.toThrow(
			'The Draft has not changed since its newest Version. Change the Draft, then save a Version.',
		)

		await article.saveBlocks([paragraph('b1', 1, 'One, changed.')])
		await expect(article.saveVersion()).resolves.toMatchObject({ revisionId: null })
	})

	it('refuses a Revision Version that changes nothing since the start or the newest', async () => {
		const article = await openArticle()
		await article.saveBlocks([paragraph('b1', 1, 'One.')])
		const revision = await article.startRevision()

		await expect(article.saveRevisionVersion(revision.id)).rejects.toThrow(
			'Nothing in Revision “Tighten the opening” has changed since it started. Write in it, then save a Version.',
		)

		await article.saveRevisionBlocks(revision.id, [paragraph('b1', 1, 'One, revised.')])
		await article.saveRevisionVersion(revision.id)
		await expect(article.saveRevisionVersion(revision.id)).rejects.toThrow(
			'Nothing in Revision “Tighten the opening” has changed since its newest Version. Write in it, then save a Version.',
		)
	})
})

describe('starting a Revision', { timeout: 60_000 }, () => {
	it('saves a Version of a Draft that has none', async () => {
		const article = await openArticle()
		await article.saveBlocks([paragraph('b1', 1, 'One.')])

		const revision = await article.startRevision('Start', 'Ben')

		expect(await article.git.head('main')).toBe(revision.baseOid)
		const saved = await article.git.readCommit(revision.baseOid)
		expect(saved).toMatchObject({ parents: [], author: 'Ben' })
		expect(saved?.message.trim()).toBe('Saved to start Revision “Start”')
	})

	it('starts from the newest Version when the Draft has not changed since', async () => {
		const article = await openArticle()
		await article.saveBlocks([paragraph('b1', 1, 'One.')])
		const first = await article.saveVersion()

		const revision = await article.startRevision()

		expect(revision.baseOid).toBe(first.oid)
		expect(await article.git.head('main')).toBe(first.oid)
		const versions = await article.rows('SELECT oid FROM version')
		expect(versions).toHaveLength(1)
	})

	it('saves a Version first when the Draft changed since its newest', async () => {
		const article = await openArticle()
		await article.saveBlocks([paragraph('b1', 1, 'One.')])
		const first = await article.saveVersion()
		await article.saveBlocks([paragraph('b1', 1, 'One, changed.')])

		const revision = await article.startRevision()

		expect(revision.baseOid).not.toBe(first.oid)
		expect((await article.git.readCommit(revision.baseOid))?.parents).toEqual([first.oid])
		const blocks = await article.listRevisionBlocks(revision.id)
		expect(blocks.map((row) => textOf(row.json))).toEqual(['One, changed.'])
	})
})
