import {
	type DocumentEntry,
	documentListSchema,
	documentReplySchema,
	type NewDocument,
	newPagesReplySchema,
	type NewPages,
	type PageEdit,
	type ScanEngine,
} from '../../shared/document'
import { send } from '../lib/http'

/** The document library over HTTP — `docs/documents.md`. Pages and scans
 * arrive over the Document Room's socket instead, so a call that changes them
 * answers nothing and the sync carries the result. Every page is named by its
 * key. */

const base = '/api/documents'

const documentUrl = (id: string) => `${base}/${encodeURIComponent(id)}`

export const pageImageUrl = (id: string, key: number) =>
	`${documentUrl(id)}/pages/${key}/image`

export async function fetchDocuments(): Promise<DocumentEntry[]> {
	return documentListSchema.parse(await send(base)).documents
}

export async function fetchDocument(id: string): Promise<DocumentEntry> {
	return documentReplySchema.parse(await send(documentUrl(id))).document
}

export async function createDocument(sent: NewDocument): Promise<DocumentEntry> {
	return documentReplySchema.parse(await send(base, { method: 'POST', json: sent }))
		.document
}

export async function renameDocument(id: string, title: string): Promise<DocumentEntry> {
	const answer = await send(documentUrl(id), { method: 'PATCH', json: { title } })

	return documentReplySchema.parse(answer).document
}

export async function deleteDocument(id: string): Promise<void> {
	await send(documentUrl(id), { method: 'DELETE' })
}

export async function uploadSource(id: string, file: Blob): Promise<void> {
	await send(`${documentUrl(id)}/source`, {
		method: 'PUT',
		body: file,
		type: 'application/pdf',
	})
}

export async function uploadPageImage(
	id: string,
	key: number,
	image: Blob,
): Promise<void> {
	await send(pageImageUrl(id, key), { method: 'PUT', body: image })
}

/** Takes the page out of the document and deletes its image and scans. */
export async function deletePage(id: string, key: number): Promise<void> {
	await send(`${documentUrl(id)}/pages/${key}`, { method: 'DELETE' })
}

/** Moves a page to right after the page with key `afterPage`, or first. */
export async function movePage(id: string, key: number, afterPage: number | null) {
	await send(`${documentUrl(id)}/move`, {
		method: 'POST',
		json: { page: key, afterPage },
	})
}

/** Answers the keys of the new pages, in order. */
export async function addPages(id: string, sent: NewPages): Promise<number[]> {
	const answer = await send(`${documentUrl(id)}/pages`, { method: 'POST', json: sent })

	return newPagesReplySchema.parse(answer).pages
}

/** Changes the scan a page shows, its name, or both. */
export async function editPage(id: string, key: number, edit: PageEdit): Promise<void> {
	await send(`${documentUrl(id)}/pages/${key}`, { method: 'PATCH', json: edit })
}

export async function requestScans(
	id: string,
	keys: readonly number[],
	engine: ScanEngine,
): Promise<void> {
	await send(`${documentUrl(id)}/scans`, {
		method: 'POST',
		json: { pages: keys, engine },
	})
}

export async function stopScans(id: string): Promise<void> {
	await send(`${documentUrl(id)}/scans/stop`, { method: 'POST', json: {} })
}
