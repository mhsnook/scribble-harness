import { describe, expect, it } from 'vitest'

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
	type RevisionState,
	revisionStates,
} from '../../src/shared/revision'
import {
	acceptRevisionRequestSchema,
	addCommentRequestSchema,
	editRevisionRequestSchema,
} from '../../src/shared/revisions-rpc'
import { mergeSnapshots } from '../../src/shared/version'
import { snap } from './version-fixtures'

const baseOid = 'a'.repeat(40)
const headOid = 'b'.repeat(40)

function revision(state: RevisionState, over: Partial<Revision> = {}): Revision {
	return {
		id: 'rev1',
		title: 'Fix the dates',
		author: 'Ada',
		state,
		baseOid,
		headOid,
		mergedOid: null,
		createdAt: 1,
		updatedAt: 1,
		submittedAt: state === 'submitted' ? 2 : null,
		decidedAt: null,
		decidedBy: null,
		...over,
	}
}

function comment(over: Partial<Comment> = {}): Comment {
	return {
		id: 'c1',
		revisionId: 'rev1',
		type: 'comment',
		anchor: { kind: 'blocks', blockIds: ['b1'] },
		body: 'Which year?',
		author: 'Grace',
		state: 'open',
		parentId: null,
		referenceId: null,
		versionOid: headOid,
		createdAt: 3,
		resolvedAt: null,
		resolvedBy: null,
		...over,
	}
}

/** The states a guard allows, so each guard reads as one line of the state machine. */
function allowed(guard: (revision: Revision) => string | null): RevisionState[] {
	return revisionStates.filter((state) => guard(revision(state)) === null)
}

describe('the Revision state machine', () => {
	it('submits a Revision being written', () => {
		expect(allowed(cannotSubmit)).toEqual(['drafting'])
	})

	it('refuses to submit a Revision with no Version', () => {
		expect(cannotSubmit(revision('drafting', { headOid: null }))).toBe(
			'Revision “Fix the dates” has no Version yet. Save a Version before submitting it.',
		)
	})

	it('withdraws a submitted Revision', () => {
		expect(allowed(cannotWithdraw)).toEqual(['submitted'])
	})

	it('declines a Revision being written or submitted', () => {
		expect(allowed(cannotDecline)).toEqual(['drafting', 'submitted'])
		expect(cannotDecline(revision('accepted'))).toBe(
			'Revision “Fix the dates” is Accepted, which is final.',
		)
	})

	it('restores a Declined Revision', () => {
		expect(allowed(cannotRestore)).toEqual(['declined'])
	})

	it('accepts a submitted Revision', () => {
		expect(allowed(cannotAccept)).toEqual(['submitted'])
	})

	it('lets the author write while the Revision is being written', () => {
		expect(allowed(cannotWrite)).toEqual(['drafting'])
		expect(cannotWrite(revision('submitted'))).toBe(
			'Revision “Fix the dates” is submitted. Withdraw it to keep writing.',
		)
	})

	it('holds an Accepted Revision final for edits and Comments', () => {
		expect(allowed(cannotEditRevision)).toEqual(['drafting', 'submitted', 'declined'])
		expect(allowed(cannotComment)).toEqual(['drafting', 'submitted', 'declined'])
	})
})

describe('Comment guards', () => {
	it('replies to a Comment that opens a thread on the same Revision', () => {
		expect(cannotReply(comment(), 'c1', 'rev1', 'comment')).toBeNull()
	})

	it('refuses a reply to a missing Comment, another Revision, or a reply', () => {
		expect(cannotReply(undefined, 'c9', 'rev1', 'comment')).toBe(
			'No Comment carries the id c9.',
		)
		expect(cannotReply(comment(), 'c1', 'rev1', 'source_request')).toBe(
			'A reply is a plain Comment, so it cannot be a Source request.',
		)
		expect(cannotReply(comment(), 'c1', 'rev2', 'comment')).toBe(
			'Comment c1 belongs to another Revision.',
		)
		expect(cannotReply(comment({ parentId: 'c0' }), 'c1', 'rev1', 'comment')).toMatch(
			/another reply/,
		)
	})

	it('resolves an open Comment and reopens a resolved one', () => {
		expect(cannotResolve(comment(), 'Ada')).toBeNull()
		expect(cannotResolve(comment({ state: 'resolved' }), 'Ada')).toBe(
			'This Comment is resolved already.',
		)
		expect(cannotReopen(comment({ state: 'resolved' }))).toBeNull()
		expect(cannotReopen(comment())).toBe('This Comment is open already.')
	})

	it('refuses to resolve or reopen a reply on its own', () => {
		expect(cannotResolve(comment({ parentId: 'c0' }), 'Ada')).toMatch(
			/with the Comment it answers/,
		)
		expect(cannotReopen(comment({ parentId: 'c0', state: 'resolved' }))).toMatch(
			/with the Comment it answers/,
		)
	})

	it('lets only its asker withdraw a Source request', () => {
		const request = comment({ type: 'source_request', author: 'Grace' })

		expect(cannotResolve(request, 'Grace')).toBeNull()
		expect(cannotResolve(request, 'Ada')).toBe(
			'Only Grace, who asked it, may withdraw this Source request. Anyone may answer it with a Reference.',
		)
	})

	it('answers an open Source request with a Reference the Plan holds', () => {
		const request = comment({ type: 'source_request' })

		expect(cannotAnswer(request, 'r1', ['r1'])).toBeNull()
		expect(cannotAnswer(request, 'r9', ['r1'])).toBe(
			'No Reference in the Plan carries the id r9.',
		)
		expect(cannotAnswer(comment(), 'r1', ['r1'])).toMatch(/Only a Source request/)
		expect(cannotAnswer({ ...request, state: 'resolved' }, 'r1', ['r1'])).toMatch(
			/already/,
		)
	})

	it('counts an unresolved Source request on the Revision as open', () => {
		const comments = [
			comment({ id: 'c1', type: 'source_request' }),
			comment({ id: 'c2', type: 'source_request', state: 'resolved' }),
			comment({ id: 'c3', type: 'comment' }),
			comment({ id: 'c4', type: 'source_request', revisionId: 'rev2' }),
		]

		expect(openSourceRequests('rev1', comments).map((open) => open.id)).toEqual(['c1'])
	})
})

describe('what blocks Accepting', () => {
	const base = snap([['b1', 'One.']])
	const conflicted = mergeSnapshots({
		base,
		draft: snap([['b1', 'One, Draft.']]),
		revision: snap([['b1', 'One, Revision.']]),
	})

	it('answers nothing for a submitted Revision with a clean merge', () => {
		const clean = mergeSnapshots({ base, draft: base, revision: base })

		expect(acceptBlockers(revision('submitted'), [comment()], clean)).toEqual([])
	})

	it('answers the state, each open Source request and each unpicked Conflict', () => {
		const blockers = acceptBlockers(
			revision('drafting'),
			[comment({ type: 'source_request' })],
			conflicted,
		)

		expect(blockers.map((blocker) => blocker.kind)).toEqual([
			'state',
			'source_request',
			'conflict',
		])
		expect(blockers[1].reason).toMatch(/A Source request from Grace is open/)
	})

	it('drops a Conflict once it has a pick', () => {
		const picked = mergeSnapshots(
			{
				base,
				draft: snap([['b1', 'One, Draft.']]),
				revision: snap([['b1', 'One, Revision.']]),
			},
			{ b1: 'draft' },
		)

		expect(acceptBlockers(revision('submitted'), [], picked)).toEqual([])
	})
})

describe('the request schemas', () => {
	it('takes a reply that names its parent', () => {
		const request = addCommentRequestSchema.parse({
			type: 'comment',
			anchor: { kind: 'article' },
			body: 'Agreed.',
			author: 'Ada',
			parentId: 'c1',
		})

		expect(request.parentId).toBe('c1')
	})

	it('refuses a Comment with a blank body or a blank name', () => {
		const blank = {
			type: 'comment',
			anchor: { kind: 'article' },
			body: '  ',
			author: 'Ada',
		}

		expect(addCommentRequestSchema.safeParse(blank).success).toBe(false)
		expect(
			addCommentRequestSchema.safeParse({ ...blank, body: 'Fine.', author: ' ' }).success,
		).toBe(false)
	})

	it('clears a description with null and leaves it alone when absent', () => {
		expect(editRevisionRequestSchema.parse({ description: null })).toEqual({
			description: null,
		})
		expect(editRevisionRequestSchema.parse({ title: 'New title' })).toEqual({
			title: 'New title',
		})
	})

	it('refuses a pick that names neither side', () => {
		expect(
			acceptRevisionRequestSchema.safeParse({ picks: { b1: 'mine' }, author: 'Ada' })
				.success,
		).toBe(false)
	})
})
