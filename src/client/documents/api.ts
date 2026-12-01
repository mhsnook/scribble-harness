import {
	type DocumentDetail,
	type DocumentEntry,
	type DocumentPage,
	documentDetailSchema,
	documentListSchema,
	documentReplySchema,
	type NewDocument,
	newPagesReplySchema,
	type NewPages,
	pageReplySchema,
	type ScanEngine,
} from '../../shared/document'
import { send } from '../lib/http'

/** The document library over HTTP — `docs/documents.md`. Answers are parsed, so
 * a route that drifts from the shared schema fails here with a sentence. Every
 * page is named by its key. */

const base = '/api/documents'

const documentUrl = (id: string) => `${base}/${encodeURIComponent(id)}`

export const pageImageUrl = (id: string, key: number) =>
	`${documentUrl(id)}/pages/${key}/image`

export async function fetchDocuments(): Promise<DocumentEntry[]> {
	return documentListSchema.parse(await send(base)).documents
}

export async function fetchDocument(id: string): Promise<DocumentDetail> {
	return documentDetailSchema.parse(await send(documentUrl(id)))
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

export async function reorderPages(id: string, keys: readonly number[]): Promise<void> {
	await send(`${documentUrl(id)}/order`, { method: 'PUT', json: { pages: keys } })
}

/** Answers the keys of the new pages, in order. */
export async function addPages(id: string, sent: NewPages): Promise<number[]> {
	const answer = await send(`${documentUrl(id)}/pages`, { method: 'POST', json: sent })

	return newPagesReplySchema.parse(answer).pages
}

export async function scanPage(
	id: string,
	key: number,
	engine: ScanEngine,
): Promise<DocumentPage> {
	const answer = await send(`${documentUrl(id)}/pages/${key}/scans`, {
		method: 'POST',
		json: { engine },
	})

	return pageReplySchema.parse(answer).page
}

export async function chooseScan(
	id: string,
	key: number,
	chosenScanId: string,
): Promise<DocumentPage> {
	const answer = await send(`${documentUrl(id)}/pages/${key}`, {
		method: 'PATCH',
		json: { chosenScanId },
	})

	return pageReplySchema.parse(answer).page
}
