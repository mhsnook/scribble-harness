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

/** The document library over HTTP — `docs/documents.md`. Answers are parsed, so
 * a route that drifts from the shared schema fails here with a sentence. */

const base = '/api/documents'

const documentUrl = (id: string) => `${base}/${encodeURIComponent(id)}`

export const pageImageUrl = (id: string, page: number) =>
	`${documentUrl(id)}/pages/${page}/image`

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
	return documentReplySchema.parse(
		await send(documentUrl(id), { method: 'PATCH', json: { title } }),
	).document
}

export async function reorderPages(id: string, pages: readonly number[]): Promise<void> {
	await send(`${documentUrl(id)}/order`, { method: 'PUT', json: { pages } })
}

/** Answers the keys of the new pages, in order. */
export async function addPages(id: string, sent: NewPages): Promise<number[]> {
	const answer = await send(`${documentUrl(id)}/pages`, { method: 'POST', json: sent })

	return newPagesReplySchema.parse(answer).pages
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
	page: number,
	image: Blob,
): Promise<void> {
	await send(pageImageUrl(id, page), { method: 'PUT', body: image, type: image.type })
}

export async function scanPage(
	id: string,
	page: number,
	engine: ScanEngine,
): Promise<DocumentPage> {
	const answer = await send(`${documentUrl(id)}/pages/${page}/scans`, {
		method: 'POST',
		json: { engine },
	})

	return pageReplySchema.parse(answer).page
}

export async function chooseScan(
	id: string,
	page: number,
	chosenScanId: string,
): Promise<DocumentPage> {
	const answer = await send(`${documentUrl(id)}/pages/${page}`, {
		method: 'PATCH',
		json: { chosenScanId },
	})

	return pageReplySchema.parse(answer).page
}

type SendOptions = { method?: string; json?: unknown; body?: Blob; type?: string }

async function send(url: string, options: SendOptions = {}): Promise<unknown> {
	const { method = 'GET', json, body, type } = options
	const response = await fetch(url, {
		method,
		...(json === undefined
			? body === undefined
				? {}
				: { body, headers: { 'Content-Type': type ?? 'application/octet-stream' } }
			: { body: JSON.stringify(json), headers: { 'Content-Type': 'application/json' } }),
	})

	if (!response.ok) throw new Error(await reasonForResponse(response))
	if (response.status === 204) return null

	return response.json()
}

/** Reads the route's own sentence, or falls back to the status, because an
 * Access redirect answers HTML and `json()` throws parsing it. */
async function reasonForResponse(response: Response): Promise<string> {
	try {
		const body: unknown = await response.json()
		if (typeof body === 'object' && body !== null && 'error' in body) {
			return String(body.error)
		}
	} catch {
		/* Not JSON. */
	}

	return `The library answered ${response.status}.`
}
