import { definePartyCollection } from 'party-db'
import { z } from 'zod'

import { readAnchor } from './note'
import {
	type Comment,
	commentStates,
	commentTypes,
	type Revision,
	revisionStates,
	type Version,
} from './revision'

/**
 * The `version`, `revision` and `comment` party-db collections — `docs/revisions.md`,
 * `docs/sync.md`.
 *
 * The schemas spell the columns as the tables do: snake_case names, JSON columns
 * (`parent_oids`, `anchor`) as the text they store. `z.string()` for the JSON columns
 * sidesteps party-db's Zod-v3-only column codec (party-db#45); `toVersion`,
 * `toRevision` and `toComment` parse the text into the shapes the app reads.
 *
 * A column says "nothing here" with null where the app field is absent or null; the
 * mappings below move between the two. `seq` is left to the table, so a caller that
 * stands in for it — a Storybook mock — sets it on the row a `from` function returns.
 */

/** One `version` row, keyed by the commit's oid. */
export const versionRowSchema = z.object({
	seq: z.number().optional(),
	oid: z.string(),
	revision_id: z.string().nullable(),
	message: z.string(),
	author: z.string(),
	/** JSON text of `string[]`. */
	parent_oids: z.string(),
	accepted_revision_id: z.string().nullable(),
	created_at: z.number(),
})
export type VersionRow = z.infer<typeof versionRowSchema>

export const revisionRowSchema = z.object({
	seq: z.number().optional(),
	id: z.string(),
	title: z.string(),
	description: z.string().nullable(),
	author: z.string(),
	state: z.enum(revisionStates),
	base_oid: z.string(),
	head_oid: z.string().nullable(),
	merged_oid: z.string().nullable(),
	created_at: z.number(),
	updated_at: z.number(),
	submitted_at: z.number().nullable(),
	decided_at: z.number().nullable(),
	decided_by: z.string().nullable(),
})
export type RevisionRow = z.infer<typeof revisionRowSchema>

export const commentRowSchema = z.object({
	seq: z.number().optional(),
	id: z.string(),
	revision_id: z.string(),
	type: z.enum(commentTypes),
	/** JSON text of a `NoteAnchor`. */
	anchor: z.string(),
	body: z.string(),
	author: z.string(),
	state: z.enum(commentStates),
	parent_id: z.string().nullable(),
	reference_id: z.string().nullable(),
	version_oid: z.string(),
	created_at: z.number(),
	resolved_at: z.number().nullable(),
	resolved_by: z.string().nullable(),
})
export type CommentRow = z.infer<typeof commentRowSchema>

/** name === channel === table name, on both sides of the wire. */
export const versionCollection = definePartyCollection({
	name: 'version',
	key: 'oid',
	schema: versionRowSchema,
})

export const revisionCollection = definePartyCollection({
	name: 'revision',
	key: 'id',
	schema: revisionRowSchema,
})

export const commentCollection = definePartyCollection({
	name: 'comment',
	key: 'id',
	schema: commentRowSchema,
})

/** `syncCollections` in `sync.ts` ends with these, and the Article Agent serves
 * them all. */
export const revisionCollections = [
	versionCollection,
	revisionCollection,
	commentCollection,
]

export function toVersion(row: VersionRow): Version {
	return {
		oid: row.oid,
		revisionId: row.revision_id,
		message: row.message,
		author: row.author,
		parentOids: JSON.parse(row.parent_oids) as string[],
		acceptedRevisionId: row.accepted_revision_id,
		createdAt: row.created_at,
	}
}

export function fromVersion(version: Version): VersionRow {
	return {
		oid: version.oid,
		revision_id: version.revisionId,
		message: version.message,
		author: version.author,
		parent_oids: JSON.stringify(version.parentOids),
		accepted_revision_id: version.acceptedRevisionId,
		created_at: version.createdAt,
	}
}

export function toRevision(row: RevisionRow): Revision {
	return {
		id: row.id,
		title: row.title,
		...(row.description === null ? {} : { description: row.description }),
		author: row.author,
		state: row.state,
		baseOid: row.base_oid,
		headOid: row.head_oid,
		mergedOid: row.merged_oid,
		createdAt: row.created_at,
		updatedAt: row.updated_at,
		submittedAt: row.submitted_at,
		decidedAt: row.decided_at,
		decidedBy: row.decided_by,
	}
}

export function fromRevision(revision: Revision): RevisionRow {
	return {
		id: revision.id,
		title: revision.title,
		description: revision.description ?? null,
		author: revision.author,
		state: revision.state,
		base_oid: revision.baseOid,
		head_oid: revision.headOid,
		merged_oid: revision.mergedOid,
		created_at: revision.createdAt,
		updated_at: revision.updatedAt,
		submitted_at: revision.submittedAt,
		decided_at: revision.decidedAt,
		decided_by: revision.decidedBy,
	}
}

export function toComment(row: CommentRow): Comment {
	return {
		id: row.id,
		revisionId: row.revision_id,
		type: row.type,
		anchor: readAnchor(row.anchor),
		body: row.body,
		author: row.author,
		state: row.state,
		parentId: row.parent_id,
		referenceId: row.reference_id,
		versionOid: row.version_oid,
		createdAt: row.created_at,
		resolvedAt: row.resolved_at,
		resolvedBy: row.resolved_by,
	}
}

export function fromComment(comment: Comment): CommentRow {
	return {
		id: comment.id,
		revision_id: comment.revisionId,
		type: comment.type,
		anchor: JSON.stringify(comment.anchor),
		body: comment.body,
		author: comment.author,
		state: comment.state,
		parent_id: comment.parentId,
		reference_id: comment.referenceId,
		version_oid: comment.versionOid,
		created_at: comment.createdAt,
		resolved_at: comment.resolvedAt,
		resolved_by: comment.resolvedBy,
	}
}
