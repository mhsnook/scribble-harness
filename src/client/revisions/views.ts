import type { Revision } from '../../shared/revision'

/**
 * The Revision screen's views, apart from the screen so that the route's search
 * schema can read them without loading the editor and the Redline.
 */

export const REVISION_VIEWS = ['writing', 'redline', 'conversation'] as const
export type RevisionView = (typeof REVISION_VIEWS)[number]

/** What a Revision opens on: writing while it is being written, the Redline
 * after that, and the conversation beside either. */
export function firstViews(revision: Revision): RevisionView[] {
	return revision.state === 'drafting'
		? ['writing', 'conversation']
		: ['redline', 'conversation']
}

/** The open views after one is toggled, kept in rail order. The last one open
 * stays open, because a screen with no view is a screen with nothing on it. */
export function nextViews(
	open: readonly RevisionView[],
	view: RevisionView,
): RevisionView[] {
	const next = open.includes(view)
		? open.filter((held) => held !== view)
		: [...open, view]

	return next.length === 0
		? [...open]
		: REVISION_VIEWS.filter((one) => next.includes(one))
}
