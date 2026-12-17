import { describe, expect, it } from 'vitest'

import { versionNumbers, versionsOf } from '../../src/client/revisions/numbering'
import { revisionTimeline, threadsOf } from '../../src/client/revisions/timeline'
import type { Comment, Revision, Version } from '../../src/shared/revision'

/**
 * The conversation's timeline, and the numbers a Version is shown by. A Version
 * reads as "Version 3" in its own line, never as an oid.
 */

const oid = (n: number) => n.toString(16).padStart(40, '0')

function version(n: number, revisionId: string | null, createdAt: number): Version {
	return {
		oid: oid(n),
		revisionId,
		message: `Version ${n}`,
		author: 'Priya',
		parentOids: [],
		acceptedRevisionId: null,
		createdAt,
	}
}

const revision: Revision = {
	id: 'r1',
	title: 'Ground the delay figures',
	author: 'Priya',
	state: 'accepted',
	baseOid: oid(1),
	headOid: oid(3),
	mergedOid: oid(9),
	createdAt: 100,
	updatedAt: 500,
	submittedAt: 300,
	decidedAt: 500,
	decidedBy: 'Tomás',
}

function comment(id: string, createdAt: number, parentId: string | null = null): Comment {
	return {
		id,
		revisionId: 'r1',
		type: 'comment',
		anchor: { kind: 'article' },
		body: id,
		author: 'Tomás',
		state: 'open',
		parentId,
		referenceId: null,
		versionOid: oid(2),
		createdAt,
		resolvedAt: null,
		resolvedBy: null,
	}
}

describe('Version numbers', () => {
	const versions = [
		version(1, null, 10),
		version(2, 'r1', 120),
		version(3, 'r1', 200),
		version(4, null, 50),
	]

	it('counts each line on its own, in the order the Versions were saved', () => {
		const numbers = versionNumbers(versions)

		expect(numbers.get(oid(1))).toBe(1)
		expect(numbers.get(oid(4))).toBe(2)
		expect(numbers.get(oid(2))).toBe(1)
		expect(numbers.get(oid(3))).toBe(2)
	})

	it('lists one line newest first', () => {
		expect(versionsOf(versions, null).map((one) => one.oid)).toEqual([oid(4), oid(1)])
	})
})

describe('threads', () => {
	it('hangs each reply off the Comment it answers, oldest first', () => {
		const threads = threadsOf('r1', [
			comment('reply-late', 40, 'c1'),
			comment('c1', 10),
			comment('reply-early', 20, 'c1'),
		])

		expect(threads).toHaveLength(1)
		expect(threads[0].replies.map((one) => one.id)).toEqual(['reply-early', 'reply-late'])
	})

	it('leaves out another Revision’s Comments', () => {
		expect(threadsOf('r2', [comment('c1', 10)])).toEqual([])
	})
})

describe('the timeline', () => {
	it('reads start, Versions, Comments, submit and ruling in time order', () => {
		const items = revisionTimeline(
			revision,
			[version(2, 'r1', 120), version(3, 'r1', 200), version(1, null, 10)],
			threadsOf('r1', [comment('c1', 250)]),
		)

		expect(items.map((item) => item.kind)).toEqual([
			'started',
			'version',
			'version',
			'thread',
			'submitted',
			'decided',
		])
		expect(items.at(-1)).toMatchObject({ state: 'accepted', by: 'Tomás' })
	})

	it('puts the start before a Version saved in the same moment', () => {
		const items = revisionTimeline(revision, [version(2, 'r1', 100)], [])

		expect(items.slice(0, 2).map((item) => item.kind)).toEqual(['started', 'version'])
	})

	it('shows no ruling on a Revision that is back to being written', () => {
		const restored: Revision = {
			...revision,
			state: 'drafting',
			submittedAt: null,
			decidedAt: null,
			decidedBy: null,
		}

		expect(revisionTimeline(restored, [], []).map((item) => item.kind)).toEqual([
			'started',
		])
	})
})
