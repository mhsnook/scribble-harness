import { z } from 'zod'

import type { BlockRow, DraftChange, DraftSaved } from './draft'
import { noteAnchorSchema } from './note'
import { idSchema } from './plan/schema'
import {
	type AcceptBlocker,
	authorSchema,
	type Comment,
	commentTypes,
	type Revision,
	type Version,
} from './revision'
import { type Conflict, picksSchema } from './version/merge'
import type { Snapshot } from './version/snapshot'

/**
 * The calls the Article Agent answers for Versions, Revisions and Comments —
 * `docs/revisions.md`. Reads of the `version`, `revision` and `comment` rows come
 * through their collections, so this holds writes and the reads that need git.
 *
 * Each method that takes an object has a request schema below. The Article Agent
 * parses with it, since a `@callable` argument arrives as unchecked JSON.
 */
export interface RevisionsRpc {
	/** Save a Version of the Draft on `main`. */
	saveVersion(request: SaveVersionRequest): Promise<Version>
	readVersion(oid: string): Promise<Snapshot>
	/** The Draft as it stands, built as `saveVersion` builds a Version of it: the
	 * `block` table and the Plan's current References. */
	readDraft(): Promise<Snapshot>
	/** The Draft's Blocks with the Accepts already written into them, read in one
	 * step, so a Draft Panel can tell whether the Blocks it holds include an Accept. */
	openDraft(): Promise<OpenedDraft>

	/** Start a Revision from the Draft's newest Version, saving one first if the Draft
	 * has none or has changed since. */
	startRevision(request: StartRevisionRequest): Promise<Revision>
	editRevision(id: string, request: EditRevisionRequest): Promise<Revision>

	/** The Revision's copy of the Draft, in reading order. */
	listRevisionBlocks(revisionId: string): Promise<BlockRow[]>
	/** The delta contract of the Draft's `saveBlocks`, against the Revision's copy. */
	saveRevisionBlocks(revisionId: string, change: DraftChange): Promise<DraftSaved>
	saveRevisionVersion(revisionId: string, request: SaveVersionRequest): Promise<Version>

	submitRevision(id: string): Promise<Revision>
	withdrawRevision(id: string): Promise<Revision>
	declineRevision(id: string, request: DeclineRevisionRequest): Promise<Revision>
	restoreRevision(id: string): Promise<Revision>

	/** What Accepting would do, with no picks yet. */
	previewAccept(id: string): Promise<AcceptPreview>
	acceptRevision(id: string, request: AcceptRevisionRequest): Promise<Revision>

	addComment(revisionId: string, request: AddCommentRequest): Promise<Comment>
	resolveComment(id: string, request: ResolveCommentRequest): Promise<Comment>
	reopenComment(id: string): Promise<Comment>
	answerSourceRequest(id: string, request: AnswerSourceRequest): Promise<Comment>
}

/** What `openDraft` answers. `blocks` are in reading order, and `landedOids` holds
 * the merge Version of every Accept whose Blocks are written into them. */
export type OpenedDraft = { blocks: BlockRow[]; landedOids: string[] }

/**
 * What `previewAccept` answers. The merge reads the Draft as it stands, which is what
 * Accepting merges after it saves the Draft's unsaved changes as a Version.
 */
export type AcceptPreview = {
	conflicts: Conflict[]
	openSourceRequests: Comment[]
	/** The Draft changed since its newest Version, so Accepting saves a Version of it
	 * first. */
	draftUnsaved: boolean
	/** Every Conflict appears here unpicked, since a preview takes no picks. */
	blockers: AcceptBlocker[]
}

export const saveVersionRequestSchema = z.strictObject({
	message: z.string().trim().min(1),
	author: authorSchema,
})
export type SaveVersionRequest = z.infer<typeof saveVersionRequestSchema>

export const startRevisionRequestSchema = z.strictObject({
	title: z.string().trim().min(1),
	description: z.string().trim().min(1).optional(),
	author: authorSchema,
})
export type StartRevisionRequest = z.infer<typeof startRevisionRequestSchema>

/** An absent field stays as it is, and a null description clears it. */
export const editRevisionRequestSchema = z.strictObject({
	title: z.string().trim().min(1).optional(),
	description: z.string().trim().min(1).nullable().optional(),
})
export type EditRevisionRequest = z.infer<typeof editRevisionRequestSchema>

export const declineRevisionRequestSchema = z.strictObject({ author: authorSchema })
export type DeclineRevisionRequest = z.infer<typeof declineRevisionRequestSchema>

export const acceptRevisionRequestSchema = z.strictObject({
	picks: picksSchema,
	author: authorSchema,
})
export type AcceptRevisionRequest = z.infer<typeof acceptRevisionRequestSchema>

export const addCommentRequestSchema = z.strictObject({
	type: z.enum(commentTypes),
	anchor: noteAnchorSchema,
	body: z.string().trim().min(1),
	author: authorSchema,
	parentId: idSchema.optional(),
})
export type AddCommentRequest = z.infer<typeof addCommentRequestSchema>

export const resolveCommentRequestSchema = z.strictObject({ author: authorSchema })
export type ResolveCommentRequest = z.infer<typeof resolveCommentRequestSchema>

export const answerSourceRequestSchema = z.strictObject({
	referenceId: idSchema,
	author: authorSchema,
})
export type AnswerSourceRequest = z.infer<typeof answerSourceRequestSchema>
