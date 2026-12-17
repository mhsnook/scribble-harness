import type { NoteAnchor } from '../../shared/note'
import { type Comment, cannotResolve } from '../../shared/revision'
import type { RevisionsRpc } from '../../shared/revisions-rpc'
import { anchorLabel, type AnchorNaming } from '../notes/anchors'

/** The words for each type of Comment, in one place so the composer, the card
 * and its controls agree. */
export const commentWords: Record<
	Comment['type'],
	{
		/** "Comment", "Source request". */
		kind: string
		/** The composer's label, for the paragraph it points at. */
		label: (place: string) => string
		placeholder: string
		send: string
		sendFailure: string
		/** The quiet control that closes it, and its pending form. */
		close: string
		closing: string
		closeFailure: string
	}
> = {
	comment: {
		kind: 'Comment',
		label: (place) => `Comment on ${place}`,
		placeholder: 'Comment',
		send: 'comment',
		sendFailure: 'The Comment was not sent.',
		close: 'resolve',
		closing: 'resolving…',
		closeFailure: 'The Comment was not resolved.',
	},
	source_request: {
		kind: 'Source request',
		label: (place) => `What should support ${place}`,
		placeholder: 'Which claim needs a source, and why',
		send: 'ask',
		sendFailure: 'The Source request was not sent.',
		close: 'withdraw',
		closing: 'withdrawing…',
		closeFailure: 'The Source request was not withdrawn.',
	},
}

/** The writes a Comment's card makes, bound to one Revision. Each answers once
 * the Article Agent does, so the card can show it pending and say why it failed. */
export type CommentActions = {
	reply: (parent: Comment, body: string, author: string) => Promise<unknown>
	/** Resolves a Comment, or withdraws a Source request — `docs/revisions.md`. */
	resolve: (comment: Comment, author: string) => Promise<unknown>
	reopen: (comment: Comment) => Promise<unknown>
	answer: (comment: Comment, referenceId: string, author: string) => Promise<unknown>
}

export function commentActions(
	actions: RevisionsRpc,
	revisionId: string,
): CommentActions {
	return {
		reply: (parent, body, author) =>
			actions.addComment(revisionId, {
				type: 'comment',
				anchor: parent.anchor,
				body,
				author,
				parentId: parent.id,
			}),
		// Refused here before it is sent, so a name typed at the prompt that is not
		// the asker's gets the guard's sentence in place rather than a write.
		resolve: (comment, author) => {
			const refused = cannotResolve(comment, author)
			return refused === null
				? actions.resolveComment(comment.id, { author })
				: Promise.reject(new Error(refused))
		},
		reopen: (comment) => actions.reopenComment(comment.id),
		answer: (comment, referenceId, author) =>
			actions.answerSourceRequest(comment.id, { referenceId, author }),
	}
}

/** Where a Comment points, as the reader says it: "¶3", "¶3–¶5", "the whole
 * Revision". Null naming means the paragraphs are not read yet. */
export function commentPlace(anchor: NoteAnchor, naming: AnchorNaming | null): string {
	if (anchor.kind === 'article') return 'the whole Revision'
	if (naming === null) return 'a paragraph'

	return anchorLabel(anchor, naming).text
}

/** Numbers each Block by where a Redline draws it, so a removed paragraph has a
 * number too. */
export function redlineNaming(blockIds: readonly string[]): AnchorNaming {
	return { paragraphOrdinals: new Map(blockIds.map((id, index) => [id, index + 1])) }
}
