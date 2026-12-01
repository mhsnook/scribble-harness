import { createContext, use } from 'react'

import type { DocumentEntry } from '../../shared/document'
import type { DocumentRoomState } from './sync'

/** The document both screens show, read once by the `/documents/$documentId`
 * route: its index row, its live room, and the place in `?page=` held within
 * its pages. */
export type OpenDocument = {
	document: DocumentEntry
	room: DocumentRoomState
	place: number
}

const OpenDocumentContext = createContext<OpenDocument | null>(null)

export const OpenDocumentProvider = OpenDocumentContext.Provider

export function useOpenDocument(): OpenDocument {
	const open = use(OpenDocumentContext)
	if (open === null)
		throw new Error('useOpenDocument is for routes under /documents/$documentId.')
	return open
}
