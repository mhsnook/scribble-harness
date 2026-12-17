import { describe, expect, it } from 'vitest'

import {
	type Comment,
	commentSchema,
	type Revision,
	revisionSchema,
	type Version,
	versionSchema,
} from '../../src/shared/revision'
import {
	commentRowSchema,
	fromComment,
	fromRevision,
	fromVersion,
	revisionRowSchema,
	toComment,
	toRevision,
	toVersion,
	versionRowSchema,
} from '../../src/shared/revision-sync'

const oid = (letter: string) => letter.repeat(40)

const version: Version = {
	oid: oid('c'),
	revisionId: 'rev1',
	message: 'Correct the opening year',
	author: 'Ada',
	parentOids: [oid('a'), oid('b')],
	acceptedRevisionId: null,
	createdAt: 10,
}

const revision: Revision = {
	id: 'rev1',
	title: 'Fix the dates',
	description: 'Two dates were a year out.',
	author: 'Ada',
	state: 'declined',
	baseOid: oid('a'),
	headOid: oid('c'),
	mergedOid: null,
	createdAt: 1,
	updatedAt: 5,
	submittedAt: 3,
	decidedAt: 5,
	decidedBy: 'Grace',
}

const comment: Comment = {
	id: 'c1',
	revisionId: 'rev1',
	type: 'source_request',
	anchor: { kind: 'blocks', blockIds: ['b1', 'b2'] },
	body: 'What says 1932?',
	author: 'Grace',
	state: 'resolved',
	parentId: null,
	referenceId: 'r1',
	versionOid: oid('c'),
	createdAt: 4,
	resolvedAt: 6,
	resolvedBy: 'Ada',
}

describe('the version row', () => {
	it('maps to the app shape and back', () => {
		const row = fromVersion(version)

		expect(versionRowSchema.parse(row)).toEqual(row)
		expect(row.parent_oids).toBe(JSON.stringify([oid('a'), oid('b')]))
		expect(toVersion(row)).toEqual(version)
		expect(versionSchema.parse(toVersion(row))).toEqual(version)
	})

	it('names the Revision on the Version that Accepting wrote', () => {
		const merge = { ...version, revisionId: null, acceptedRevisionId: 'rev1' }
		const row = fromVersion(merge)

		expect(row.accepted_revision_id).toBe('rev1')
		expect(toVersion(row)).toEqual(merge)
	})

	it('keeps null for a Version of the Draft', () => {
		expect(toVersion(fromVersion({ ...version, revisionId: null })).revisionId).toBeNull()
	})
})

describe('the revision row', () => {
	it('maps to the app shape and back', () => {
		const row = fromRevision(revision)

		expect(revisionRowSchema.parse(row)).toEqual(row)
		expect(toRevision(row)).toEqual(revision)
		expect(revisionSchema.parse(toRevision(row))).toEqual(revision)
	})

	it('stores an absent description as null and reads it back as absent', () => {
		const { description: _, ...plain } = revision
		const row = fromRevision(plain)

		expect(row.description).toBeNull()
		expect(toRevision(row)).not.toHaveProperty('description')
	})
})

describe('the comment row', () => {
	it('maps to the app shape and back', () => {
		const row = fromComment(comment)

		expect(commentRowSchema.parse(row)).toEqual(row)
		expect(row.anchor).toBe(JSON.stringify(comment.anchor))
		expect(toComment(row)).toEqual(comment)
		expect(commentSchema.parse(toComment(row))).toEqual(comment)
	})

	it('reads an anchor it cannot parse as the whole Revision', () => {
		expect(toComment({ ...fromComment(comment), anchor: '{' }).anchor).toEqual({
			kind: 'article',
		})
	})
})
