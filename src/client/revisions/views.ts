import { z } from 'zod'

import type { Revision } from '../../shared/revision'

/**
 * The Revision screen's views, apart from the screen so that the route's search
 * schema can read them without loading the editor and the Redline.
 */

export const REVISION_VIEWS = ['writing', 'redline', 'conversation'] as const
export type RevisionView = (typeof REVISION_VIEWS)[number]

/** `?views=` as the route reads it. A view named twice is read once, so the
 * address bar never holds it twice. */
export const revisionViewsSearch = z
	.array(z.enum(REVISION_VIEWS))
	.min(1)
	.transform((views) => [...new Set(views)])

/** What a Revision opens on: writing while it is being written, the Redline
 * after that, and the conversation beside either. */
export function firstViews(revision: Revision): RevisionView[] {
	return revision.state === 'drafting'
		? ['writing', 'conversation']
		: ['redline', 'conversation']
}
