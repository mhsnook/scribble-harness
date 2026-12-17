import { z } from 'zod'

import { noteAnchorSchema } from './note'
import { idSchema } from './plan/schema'
import type { Conflict, MergeResult } from './version/merge'

/**
 * Versions, Revisions and Comments as rows — `docs/revisions.md` for the design,
 * `context.md` for the words. The content of a Version is `./version`; these are the
 * records the Team rules on.
 */

/** A git object id: SHA-1, or SHA-256 for a repo created in that format. */
export const oidSchema = z.string().regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/, {
	error: 'An oid is 40 or 64 lowercase hex characters.',
})

/** The name a person typed once and the browser keeps. Nothing verifies it —
 * `docs/revisions.md`, "Who wrote it". */
export const authorSchema = z.string().trim().min(1).max(80)

/** One Version: the metadata of the commit that holds its content. `revisionId` is
 * null for a Version of the Draft. */
export const versionSchema = z.strictObject({
	oid: oidSchema,
	revisionId: idSchema.nullable(),
	message: z.string().min(1),
	author: authorSchema,
	/** Two for the Version that Accepting writes, one for every other but the first. */
	parentOids: z.array(oidSchema),
	/** The Revision that Accepting merged to write this Version, and null on every
	 * other. `revisionId` stays null on it, because it is a Version of the Draft. */
	acceptedRevisionId: idSchema.nullable(),
	createdAt: z.number(),
})
export type Version = z.infer<typeof versionSchema>

export const revisionStates = ['drafting', 'submitted', 'accepted', 'declined'] as const
export type RevisionState = (typeof revisionStates)[number]

export const revisionSchema = z.strictObject({
	id: idSchema,
	title: z.string().min(1),
	description: z.string().min(1).optional(),
	author: authorSchema,
	state: z.enum(revisionStates),
	/** The Version of the Draft the Revision started from. */
	baseOid: oidSchema,
	/** The Revision's newest Version, or null until it saves one. */
	headOid: oidSchema.nullable(),
	/** The Version Accepting wrote on the Draft, or null until then. */
	mergedOid: oidSchema.nullable(),
	createdAt: z.number(),
	updatedAt: z.number(),
	/** The latest submit, and null while the Revision is not submitted or decided. */
	submittedAt: z.number().nullable(),
	/** When it was Accepted or Declined, and by whom. Both return to null when a
	 * Declined Revision is restored. */
	decidedAt: z.number().nullable(),
	decidedBy: authorSchema.nullable(),
})
export type Revision = z.infer<typeof revisionSchema>

export const commentTypes = ['comment', 'source_request'] as const
export type CommentType = (typeof commentTypes)[number]

export const commentStates = ['open', 'resolved'] as const
export type CommentState = (typeof commentStates)[number]

/** A Comment, which a person writes on a Revision. Import the type by name, because
 * the DOM declares a global `Comment` that a missing import falls back to. */
export const commentSchema = z.strictObject({
	id: idSchema,
	revisionId: idSchema,
	type: z.enum(commentTypes),
	/** The Note's anchor shape: a run of Blocks, or the whole Revision. */
	anchor: noteAnchorSchema,
	body: z.string().min(1),
	author: authorSchema,
	state: z.enum(commentStates),
	/** The Comment this one replies to. Replies go one level deep. */
	parentId: idSchema.nullable(),
	/** The Reference that answered a Source request. */
	referenceId: idSchema.nullable(),
	/** The Version the Comment was written against, so its anchor reads against the
	 * paragraphs its author saw. */
	versionOid: oidSchema,
	createdAt: z.number(),
	resolvedAt: z.number().nullable(),
	resolvedBy: authorSchema.nullable(),
})
export type Comment = z.infer<typeof commentSchema>

// Guards. Each answers null when the move is allowed, or the sentence that says why not,
// so the Article Agent throws the sentence and a client can show it on a disabled button.

function named(revision: Revision): string {
	return `Revision “${revision.title}”`
}

export function cannotSubmit(revision: Revision): string | null {
	if (revision.state !== 'drafting') {
		return `${named(revision)} is ${revision.state}, and only a Revision being written is submitted.`
	}
	if (revision.headOid === null) {
		return `${named(revision)} has no Version yet. Save a Version before submitting it.`
	}

	return null
}

export function cannotWithdraw(revision: Revision): string | null {
	if (revision.state !== 'submitted') {
		return `${named(revision)} is ${revision.state}, and only a submitted Revision is withdrawn.`
	}

	return null
}

export function cannotDecline(revision: Revision): string | null {
	if (revision.state === 'accepted')
		return `${named(revision)} is Accepted, which is final.`
	if (revision.state === 'declined') return `${named(revision)} is Declined already.`

	return null
}

export function cannotRestore(revision: Revision): string | null {
	if (revision.state !== 'declined') {
		return `${named(revision)} is ${revision.state}, and only a Declined Revision is restored.`
	}

	return null
}

/** The Revision's own state only. `acceptBlockers` adds the Conflicts and the open
 * Source requests. */
export function cannotAccept(revision: Revision): string | null {
	if (revision.state !== 'submitted') {
		return `${named(revision)} is ${revision.state}, and only a submitted Revision is Accepted.`
	}
	if (revision.headOid === null) {
		return `${named(revision)} has no Version to Accept.`
	}

	return null
}

/** Whether the Revision's Blocks may change or a Version of them be saved. The author
 * writes while it is `drafting` only, and withdraws a submitted one to keep writing. */
export function cannotWrite(revision: Revision): string | null {
	switch (revision.state) {
		case 'drafting':
			return null
		case 'submitted':
			return `${named(revision)} is submitted. Withdraw it to keep writing.`
		case 'declined':
			return `${named(revision)} is Declined. Restore it to keep writing.`
		case 'accepted':
			return `${named(revision)} is Accepted, which is final.`
	}
}

/** Whether the title or description may change. */
export function cannotEditRevision(revision: Revision): string | null {
	return revision.state === 'accepted'
		? `${named(revision)} is Accepted, which is final.`
		: null
}

/** Whether a Comment may be added, resolved, reopened or answered on this Revision. */
export function cannotComment(revision: Revision): string | null {
	return revision.state === 'accepted'
		? `${named(revision)} is Accepted, which is final.`
		: null
}

function commentWord(comment: Comment): string {
	return comment.type === 'source_request' ? 'This Source request' : 'This Comment'
}

/** Whether `parent` may take a reply of `type` on `revisionId`. A reply is a plain
 * Comment on a Comment that is not itself a reply. */
export function cannotReply(
	parent: Comment | undefined,
	parentId: string,
	revisionId: string,
	type: CommentType,
): string | null {
	if (parent === undefined) return `No Comment carries the id ${parentId}.`
	if (parent.revisionId !== revisionId) {
		return `Comment ${parentId} belongs to another Revision.`
	}
	if (parent.parentId !== null) return 'A reply answers a Comment, and not another reply.'
	if (type === 'source_request') {
		return 'A reply is a plain Comment, so it cannot be a Source request.'
	}

	return null
}

/** Resolving settles a whole thread, so it applies to the Comment that opens one.
 * `author` is the name resolving it. A Source request resolved without a Reference is
 * one its asker withdrew, so only the name that asked it may do so; nothing verifies
 * the name, so this keeps a courtesy rather than a lock. */
export function cannotResolve(comment: Comment, author: string): string | null {
	if (comment.parentId !== null) return 'A reply is resolved with the Comment it answers.'
	if (comment.state === 'resolved') return `${commentWord(comment)} is resolved already.`
	if (comment.type === 'source_request' && author !== comment.author) {
		return `Only ${comment.author}, who asked it, may withdraw this Source request. Anyone may answer it with a Reference.`
	}

	return null
}

export function cannotReopen(comment: Comment): string | null {
	if (comment.parentId !== null) return 'A reply is reopened with the Comment it answers.'
	if (comment.state === 'open') return `${commentWord(comment)} is open already.`

	return null
}

/** Whether `referenceId` may answer this Source request. `planReferenceIds` is every
 * Reference the Plan holds now. */
export function cannotAnswer(
	comment: Comment,
	referenceId: string,
	planReferenceIds: readonly string[],
): string | null {
	if (comment.type !== 'source_request') {
		return 'Only a Source request is answered with a Reference.'
	}
	if (comment.state === 'resolved') return 'This Source request is resolved already.'
	if (!planReferenceIds.includes(referenceId)) {
		return `No Reference in the Plan carries the id ${referenceId}.`
	}

	return null
}

/** The Source requests that hold a Revision open: unresolved, and on that Revision. */
export function openSourceRequests(
	revisionId: string,
	comments: readonly Comment[],
): Comment[] {
	return comments.filter(
		(comment) =>
			comment.revisionId === revisionId &&
			comment.type === 'source_request' &&
			comment.parentId === null &&
			comment.state === 'open',
	)
}

/** One thing that stops a Revision being Accepted, with the sentence to show. */
export type AcceptBlocker =
	| { kind: 'state'; reason: string }
	| { kind: 'source_request'; comment: Comment; reason: string }
	| { kind: 'conflict'; conflict: Conflict; reason: string }

/**
 * Everything that stops Accepting, in the order the person Accepting meets them. Empty
 * when the Revision may be Accepted. `merge` is the merge run with the picks in hand, so
 * a Conflict with a pick blocks nothing.
 */
export function acceptBlockers(
	revision: Revision,
	comments: readonly Comment[],
	merge: MergeResult,
): AcceptBlocker[] {
	const blockers: AcceptBlocker[] = []

	const state = cannotAccept(revision)
	if (state !== null) blockers.push({ kind: 'state', reason: state })

	for (const comment of openSourceRequests(revision.id, comments)) {
		blockers.push({
			kind: 'source_request',
			comment,
			reason: `A Source request from ${comment.author} is open. Answer it with a Reference, or ask them to withdraw it.`,
		})
	}

	for (const conflict of merge.conflicts) {
		if (conflict.pick !== null) continue
		blockers.push({
			kind: 'conflict',
			conflict,
			reason:
				'The Draft and this Revision both changed a paragraph. Pick which one to keep.',
		})
	}

	return blockers
}
