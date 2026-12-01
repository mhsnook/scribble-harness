import { env, runDurableObjectAlarm, runInDurableObject, SELF } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'

import type { DocumentRoom } from '../../src/server/documents/room'
import type { ScanResult } from '../../src/server/llm/vision'
import {
	type DocumentEntry,
	documentListSchema,
	documentReplySchema,
	newPagesReplySchema,
} from '../../src/shared/document'
import type { PageRow, ScanJobRow, ScanRow } from '../../src/shared/document-sync'
import { isBatch, openSyncSocket } from './sync-socket'

/** The document library over its HTTP routes, with each document's pages,
 * scans and scan jobs read from inside its Document Room. No test calls a
 * model: each one that scans scripts the room's scanner first. */

const base = 'https://harness.test/api/documents'

beforeEach(async () => {
	await env.DB.prepare('DELETE FROM document').run()
})

function roomStub(id: string) {
	return env.DocumentRoom.get(env.DocumentRoom.idFromName(id))
}

function inRoom<T>(id: string, run: (room: DocumentRoom) => T | Promise<T>): Promise<T> {
	return runInDurableObject(roomStub(id), run)
}

/** Rows straight from the room's SQLite. `ctx` is protected on the class, and a
 * test reads it anyway, because the tables are what the room promises. */
function rows<T>(id: string, query: string): Promise<T[]> {
	return inRoom(id, (room) =>
		(room as unknown as { ctx: DurableObjectState }).ctx.storage.sql
			.exec(query)
			.toArray(),
	) as Promise<T[]>
}

const order = async (id: string) =>
	(await rows<PageRow>(id, 'SELECT page FROM page ORDER BY position')).map(
		(row) => row.page,
	)

async function created(title = 'A scan', pageCount = 3): Promise<DocumentEntry> {
	const response = await SELF.fetch(base, {
		method: 'POST',
		body: JSON.stringify({ title, pageCount }),
		headers: { 'Content-Type': 'application/json' },
	})
	expect(response.status).toBe(201)

	return documentReplySchema.parse(await response.json()).document
}

function send(path: string, body: unknown, method = 'POST'): Promise<Response> {
	return SELF.fetch(`${base}${path}`, {
		method,
		body: JSON.stringify(body),
		headers: { 'Content-Type': 'application/json' },
	})
}

function uploadImage(id: string, page: number, type = 'image/jpeg'): Promise<Response> {
	return SELF.fetch(`${base}/${id}/pages/${page}/image`, {
		method: 'PUT',
		body: new Uint8Array([1, 2, 3]),
		headers: { 'Content-Type': type },
	})
}

async function addPages(id: string, afterPage: number | null, count: number) {
	const response = await send(`/${id}/pages`, { afterPage, count })
	expect(response.status).toBe(201)

	return newPagesReplySchema.parse(await response.json()).pages
}

async function entry(id: string): Promise<DocumentEntry> {
	const response = await SELF.fetch(`${base}/${id}`)
	return documentReplySchema.parse(await response.json()).document
}

/** Puts a scripted scanner in the room. */
function scriptScanner(id: string, scan: () => Promise<ScanResult>): Promise<void> {
	return inRoom(id, (room) => {
		room.scanner = scan
	})
}

const read = (text: string): ScanResult => ({
	text,
	inputTokens: 1000,
	outputTokens: 200,
	reasoningTokens: 0,
	finishReason: 'stop',
})

/** Pages waiting or being scanned in the room. */
const busy = (id: string) =>
	rows<ScanJobRow>(id, `SELECT * FROM scan_job WHERE state IN ('queued', 'running')`)

/** Queues scans and waits for the queue to drain. The room's own alarm fires
 * by itself in the test runtime too, so this nudges it and polls rather than
 * assuming its own alarm call did the work. */
async function scanned(id: string, pages: number[]): Promise<void> {
	expect((await send(`/${id}/scans`, { pages, engine: 'gemma' })).status).toBe(202)
	for (let tries = 0; tries < 200; tries += 1) {
		await runDurableObjectAlarm(roomStub(id))
		if ((await busy(id)).length === 0) return
		await new Promise((resolve) => setTimeout(resolve, 10))
	}
	throw new Error('The scan queue did not drain.')
}

describe('creating a document', () => {
	it('opens its pages in the room and lists it with their count', async () => {
		const document = await created('Harbour records', 4)

		expect(await order(document.id)).toEqual([1, 2, 3, 4])
		const { documents } = documentListSchema.parse(await (await SELF.fetch(base)).json())
		expect(documents.map((one) => [one.title, one.pageCount])).toEqual([
			['Harbour records', 4],
		])
	})

	it('answers a malformed body with a sentence the client can show', async () => {
		const response = await SELF.fetch(base, {
			method: 'POST',
			body: '{ not json',
			headers: { 'Content-Type': 'application/json' },
		})

		expect(response.status).toBe(400)
		expect(await response.json()).toHaveProperty('error')
	})

	it('refuses a document with no title', async () => {
		expect((await send('', { title: ' ', pageCount: 3 })).status).toBe(400)
	})
})

describe('page images', () => {
	it('marks a page as having its image once it is stored', async () => {
		const { id } = await created()

		expect((await uploadImage(id, 2)).status).toBe(204)

		const pages = await rows<PageRow>(id, 'SELECT * FROM page ORDER BY position')
		expect(pages.map((page) => page.has_image)).toEqual([0, 1, 0])
	})

	it('refuses an SVG, which the image route would serve as a page that runs scripts', async () => {
		const { id } = await created()

		expect((await uploadImage(id, 1, 'image/svg+xml')).status).toBe(400)
	})

	it('serves images with sniffing off', async () => {
		const { id } = await created()
		await uploadImage(id, 1)

		const response = await SELF.fetch(`${base}/${id}/pages/1/image`)

		expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff')
	})

	it('refuses a second image for a page, since browsers cache the first forever', async () => {
		const { id } = await created()
		await uploadImage(id, 1)

		expect((await uploadImage(id, 1)).status).toBe(409)
	})

	it('refuses a page the document does not have', async () => {
		const { id } = await created()

		expect((await uploadImage(id, 9)).status).toBe(404)
	})
})

describe('the order of pages', () => {
	it('moves a page right after another', async () => {
		const { id } = await created()

		expect((await send(`/${id}/move`, { page: 3, afterPage: 1 })).status).toBe(204)

		expect(await order(id)).toEqual([1, 3, 2])
	})

	it('moves a page to the front', async () => {
		const { id } = await created()
		await send(`/${id}/move`, { page: 3, afterPage: null })

		expect(await order(id)).toEqual([3, 1, 2])
	})

	it('puts new pages after the page a key names, wherever it now sits', async () => {
		const { id } = await created()
		await send(`/${id}/move`, { page: 3, afterPage: null })

		expect(await addPages(id, 3, 2)).toEqual([4, 5])
		expect(await order(id)).toEqual([3, 4, 5, 1, 2])
		expect((await entry(id)).pageCount).toBe(5)
	})

	it('puts new pages first', async () => {
		const { id } = await created()
		await addPages(id, null, 1)

		expect(await order(id)).toEqual([4, 1, 2, 3])
	})

	it('refuses a key the document does not have', async () => {
		const { id } = await created()

		expect((await send(`/${id}/pages`, { afterPage: 9, count: 1 })).status).toBe(404)
		expect((await send(`/${id}/move`, { page: 9, afterPage: null })).status).toBe(404)
	})
})

describe('deleting a page', () => {
	it('takes it, its image and its scans out', async () => {
		const { id } = await created()
		await uploadImage(id, 2)
		await scriptScanner(id, async () => read('page two'))
		await scanned(id, [2])

		expect((await SELF.fetch(`${base}/${id}/pages/2`, { method: 'DELETE' })).status).toBe(
			204,
		)

		expect(await order(id)).toEqual([1, 3])
		expect(await rows(id, 'SELECT * FROM scan')).toEqual([])
		expect(await env.DOCUMENTS.get(`documents/${id}/pages/2`)).toBeNull()
		expect((await entry(id)).pageCount).toBe(2)
	})

	it('never hands a deleted key to a new page, since browsers cache images by key', async () => {
		const { id } = await created()
		await SELF.fetch(`${base}/${id}/pages/3`, { method: 'DELETE' })

		expect(await addPages(id, 2, 1)).toEqual([4])
	})
})

describe('scanning', () => {
	it('reads queued pages in the room and makes the first scan the shown one', async () => {
		const { id } = await created()
		await uploadImage(id, 1)
		await uploadImage(id, 2)
		await scriptScanner(id, async () => read('the harbour froze'))

		await scanned(id, [1, 2])

		const scans = await rows<ScanRow>(id, 'SELECT * FROM scan ORDER BY page')
		expect(scans.map((scan) => [scan.page, scan.text, scan.finish_reason])).toEqual([
			[1, 'the harbour froze', 'stop'],
			[2, 'the harbour froze', 'stop'],
		])
		const pages = await rows<PageRow>(id, 'SELECT * FROM page WHERE page = 1')
		expect(pages[0].chosen_scan_id).toBe(scans[0].id)
		expect(await rows(id, 'SELECT * FROM scan_job')).toEqual([])
		expect((await entry(id)).scannedCount).toBe(2)
	})

	it('records why a model stopped, so an empty page can say why it is empty', async () => {
		const { id } = await created()
		await uploadImage(id, 1)
		await scriptScanner(id, async () => ({
			...read(''),
			outputTokens: 6000,
			finishReason: 'length',
		}))

		await scanned(id, [1])

		const [scan] = await rows<ScanRow>(id, 'SELECT * FROM scan')
		expect([scan.text, scan.finish_reason, scan.output_tokens]).toEqual([
			'',
			'length',
			6000,
		])
	})

	it('skips a page with no image yet', async () => {
		const { id } = await created()

		const response = await send(`/${id}/scans`, { pages: [1], engine: 'gemma' })

		expect(await response.json()).toEqual({ queued: 0 })
	})

	it('marks a failed scan with a sentence and keeps the reason off the screen', async () => {
		const { id } = await created()
		await uploadImage(id, 1)
		await scriptScanner(id, async () => {
			throw new Error(
				'Too many redirects https://example.cloudflareaccess.com/?token=secret',
			)
		})

		await scanned(id, [1])

		const [job] = await rows<ScanJobRow>(id, 'SELECT * FROM scan_job')
		expect(job.state).toBe('failed')
		expect(job.failure).not.toContain('secret')
	})

	it('drops the waiting scans when stopped, and lets the running ones finish', async () => {
		const { id } = await created()
		for (const page of [1, 2, 3]) await uploadImage(id, page)
		// Never settles, so two scans stay running while the third waits.
		await scriptScanner(id, () => new Promise<ScanResult>(() => {}))
		await send(`/${id}/scans`, { pages: [1, 2, 3], engine: 'gemma' })
		await runDurableObjectAlarm(roomStub(id))
		await expect
			.poll(
				async () =>
					(await rows<ScanJobRow>(id, `SELECT * FROM scan_job WHERE state = 'running'`))
						.length,
			)
			.toBe(2)

		expect((await send(`/${id}/scans/stop`, {})).status).toBe(204)

		const left = await rows<ScanJobRow>(id, 'SELECT * FROM scan_job ORDER BY page')
		expect(left.map((job) => [job.page, job.state])).toEqual([
			[1, 'running'],
			[2, 'running'],
		])
	})

	it('lets the writer choose another scan of the same page', async () => {
		const { id } = await created()
		await uploadImage(id, 1)
		await scriptScanner(id, async () => read('first'))
		await scanned(id, [1])
		await scriptScanner(id, async () => read('second'))
		await scanned(id, [1])
		const scans = await rows<ScanRow>(id, 'SELECT * FROM scan ORDER BY created_at, seq')

		const response = await send(`/${id}/pages/1`, { chosenScanId: scans[1].id }, 'PATCH')

		expect(response.status).toBe(204)
		const [page] = await rows<PageRow>(id, 'SELECT * FROM page WHERE page = 1')
		expect(page.chosen_scan_id).toBe(scans[1].id)
	})
})

describe('naming a page', () => {
	it('saves a name and clears it with an empty one', async () => {
		const { id } = await created()
		const label = async () =>
			(await rows<PageRow>(id, 'SELECT label FROM page WHERE page = 3'))[0].label

		expect((await send(`/${id}/pages/3`, { label: 'diagrams' }, 'PATCH')).status).toBe(
			204,
		)
		expect(await label()).toBe('diagrams')

		await send(`/${id}/pages/3`, { label: '' }, 'PATCH')
		expect(await label()).toBeNull()
	})
})

describe('the room socket', () => {
	it('shows a subscriber the scan landing', async () => {
		const { id } = await created()
		await uploadImage(id, 1)
		await scriptScanner(id, async () => read('live'))
		const reader = await openSyncSocket(id, undefined, 'document-room')
		await reader.next('page')

		await scanned(id, [1])

		const { batches } = await reader.settled()
		// Skips the empty snapshot the socket sends for `scan` on connect.
		const scan = batches.find(
			(batch) => isBatch(batch) && batch.channel === 'scan' && batch.ops.length > 0,
		)
		expect(scan?.ops[0]).toMatchObject({ type: 'insert', value: { text: 'live' } })
	})

	it('refuses a client collection write', async () => {
		const { id } = await created()

		const response = await SELF.fetch(
			`https://harness.test/parties/document-room/${id}`,
			{
				method: 'POST',
				body: '{}',
			},
		)

		expect(response.status).toBe(403)
	})
})

describe('deleting a document', () => {
	it('removes its index row, its room and its stored files', async () => {
		const { id } = await created()
		await uploadImage(id, 1)

		expect((await SELF.fetch(`${base}/${id}`, { method: 'DELETE' })).status).toBe(204)

		expect((await SELF.fetch(`${base}/${id}`)).status).toBe(404)
		expect((await env.DOCUMENTS.list({ prefix: `documents/${id}/` })).objects).toEqual([])
	})
})
