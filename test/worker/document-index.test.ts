import { env, SELF } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'

import {
	type DocumentEntry,
	documentDetailSchema,
	documentListSchema,
	documentReplySchema,
	newPagesReplySchema,
	pageReplySchema,
} from '../../src/shared/document'

/** The document library over its HTTP routes. A scan calls a model, so these
 * tests write scan rows directly and cover everything around them. */

const base = 'https://harness.test/api/documents'

beforeEach(async () => {
	await env.DB.batch([
		env.DB.prepare('DELETE FROM document_scan'),
		env.DB.prepare('DELETE FROM document_page'),
		env.DB.prepare('DELETE FROM document'),
	])
})

async function created(title = 'A scan', pageCount = 3): Promise<DocumentEntry> {
	const response = await SELF.fetch(base, {
		method: 'POST',
		body: JSON.stringify({ title, pageCount }),
		headers: { 'Content-Type': 'application/json' },
	})
	expect(response.status).toBe(201)

	return documentReplySchema.parse(await response.json()).document
}

function uploadImage(id: string, page: number, type = 'image/jpeg'): Promise<Response> {
	return SELF.fetch(`${base}/${id}/pages/${page}/image`, {
		method: 'PUT',
		body: new Uint8Array([1, 2, 3]),
		headers: { 'Content-Type': type },
	})
}

async function insertScan(id: string, page: number, scanId: string, text: string) {
	await env.DB.prepare(
		`INSERT INTO document_scan (id, document_id, page, engine, text, created_at)
		VALUES (?, ?, ?, 'moondream', ?, ?)`,
	)
		.bind(scanId, id, page, text, Date.now())
		.run()
}

async function detail(id: string) {
	const response = await SELF.fetch(`${base}/${id}`)
	expect(response.status).toBe(200)

	return documentDetailSchema.parse(await response.json())
}

describe('creating a document', () => {
	it('lists it with no pages scanned', async () => {
		const document = await created('Harbour records', 100)

		const response = await SELF.fetch(base)
		const { documents } = documentListSchema.parse(await response.json())

		expect(documents).toEqual([document])
		expect(document.pageCount).toBe(100)
		expect(document.scannedCount).toBe(0)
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
		const response = await SELF.fetch(base, {
			method: 'POST',
			body: JSON.stringify({ title: ' ', pageCount: 3 }),
			headers: { 'Content-Type': 'application/json' },
		})

		expect(response.status).toBe(400)
	})
})

describe('renaming a document', () => {
	it('saves the new name', async () => {
		const { id } = await created('3 images')

		const response = await SELF.fetch(`${base}/${id}`, {
			method: 'PATCH',
			body: JSON.stringify({ title: 'Harbour records' }),
			headers: { 'Content-Type': 'application/json' },
		})

		expect(documentReplySchema.parse(await response.json()).document.title).toBe(
			'Harbour records',
		)
	})

	it('refuses an empty name', async () => {
		const { id } = await created()

		const response = await SELF.fetch(`${base}/${id}`, {
			method: 'PATCH',
			body: JSON.stringify({ title: '  ' }),
			headers: { 'Content-Type': 'application/json' },
		})

		expect(response.status).toBe(400)
	})
})

describe('page images', () => {
	it('marks a page as having an image once it is stored', async () => {
		const { id } = await created()

		expect((await uploadImage(id, 2)).status).toBe(204)

		const { pages } = await detail(id)
		expect(pages.map((page) => page.hasImage)).toEqual([false, true, false])
	})

	it('serves the stored image back', async () => {
		const { id } = await created()
		await uploadImage(id, 1, 'image/png')

		const response = await SELF.fetch(`${base}/${id}/pages/1/image`)

		expect(response.headers.get('Content-Type')).toBe('image/png')
		expect(new Uint8Array(await response.arrayBuffer())).toEqual(
			new Uint8Array([1, 2, 3]),
		)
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

		expect((await uploadImage(id, 4)).status).toBe(404)
	})

	it('refuses a body that is not an image', async () => {
		const { id } = await created()

		expect((await uploadImage(id, 1, 'application/pdf')).status).toBe(400)
	})
})

describe('choosing a scan', () => {
	it('switches the shown scan to another scan of the same page', async () => {
		const { id } = await created()
		await uploadImage(id, 1)
		await insertScan(id, 1, 'first', 'one reading')
		await insertScan(id, 1, 'second', 'another reading')

		const response = await SELF.fetch(`${base}/${id}/pages/1`, {
			method: 'PATCH',
			body: JSON.stringify({ chosenScanId: 'second' }),
			headers: { 'Content-Type': 'application/json' },
		})
		const { page } = pageReplySchema.parse(await response.json())

		expect(page.chosenScanId).toBe('second')
		expect(page.scans.map((scan) => scan.id)).toEqual(['first', 'second'])
	})

	it('refuses a scan from a different page', async () => {
		const { id } = await created()
		await uploadImage(id, 1)
		await uploadImage(id, 2)
		await insertScan(id, 2, 'elsewhere', 'page two')

		const response = await SELF.fetch(`${base}/${id}/pages/1`, {
			method: 'PATCH',
			body: JSON.stringify({ chosenScanId: 'elsewhere' }),
			headers: { 'Content-Type': 'application/json' },
		})

		expect(response.status).toBe(404)
	})

	it('counts a page as scanned once, however many scans it has', async () => {
		const { id } = await created()
		await uploadImage(id, 1)
		await insertScan(id, 1, 'a', 'x')
		await insertScan(id, 1, 'b', 'y')

		expect((await detail(id)).document.scannedCount).toBe(1)
	})
})

describe('deleting a document', () => {
	it('removes its rows and its stored files', async () => {
		const { id } = await created()
		await uploadImage(id, 1)
		await insertScan(id, 1, 'a', 'x')

		expect((await SELF.fetch(`${base}/${id}`, { method: 'DELETE' })).status).toBe(204)

		expect((await SELF.fetch(`${base}/${id}`)).status).toBe(404)
		const left = await env.DOCUMENTS.list({ prefix: `documents/${id}/` })
		expect(left.objects).toEqual([])
		const scans = await env.DB.prepare('SELECT COUNT(*) AS n FROM document_scan').first<{
			n: number
		}>()
		expect(scans?.n).toBe(0)
	})
})

function reorder(id: string, pages: number[]): Promise<Response> {
	return SELF.fetch(`${base}/${id}/order`, {
		method: 'PUT',
		body: JSON.stringify({ pages }),
		headers: { 'Content-Type': 'application/json' },
	})
}

async function addPages(
	id: string,
	afterPage: number | null,
	count: number,
): Promise<number[]> {
	const response = await SELF.fetch(`${base}/${id}/pages`, {
		method: 'POST',
		body: JSON.stringify({ afterPage, count }),
		headers: { 'Content-Type': 'application/json' },
	})
	expect(response.status).toBe(201)

	return newPagesReplySchema.parse(await response.json()).pages
}

const order = async (id: string) => (await detail(id)).pages.map((page) => page.page)

describe('reordering pages', () => {
	it('lists the pages in the new order, each keeping its scans', async () => {
		const { id } = await created()
		await uploadImage(id, 3)
		await insertScan(id, 3, 'third', 'page three')

		expect((await reorder(id, [3, 1, 2])).status).toBe(204)

		const { pages } = await detail(id)
		expect(pages.map((page) => page.page)).toEqual([3, 1, 2])
		expect(pages[0].scans.map((scan) => scan.text)).toEqual(['page three'])
	})

	it('refuses an order that leaves a page out', async () => {
		const { id } = await created()

		expect((await reorder(id, [2, 1])).status).toBe(409)
		expect(await order(id)).toEqual([1, 2, 3])
	})

	it('refuses an order that names a page twice', async () => {
		const { id } = await created()

		expect((await reorder(id, [1, 1, 2])).status).toBe(409)
	})
})

describe('adding pages to a document', () => {
	it('puts new pages at the end, under new keys', async () => {
		const { id } = await created()

		expect(await addPages(id, 3, 2)).toEqual([4, 5])
		expect(await order(id)).toEqual([1, 2, 3, 4, 5])
		expect((await detail(id)).document.pageCount).toBe(5)
	})

	it('puts new pages at the beginning', async () => {
		const { id } = await created()
		await addPages(id, null, 1)

		expect(await order(id)).toEqual([4, 1, 2, 3])
	})

	it('puts new pages after the page a key names, wherever it now sits', async () => {
		const { id } = await created()
		await reorder(id, [3, 2, 1])

		await addPages(id, 3, 2)

		expect(await order(id)).toEqual([3, 4, 5, 2, 1])
	})

	it('opens the new pages with no image until one is stored', async () => {
		const { id } = await created()
		const [added] = await addPages(id, 3, 1)

		expect((await detail(id)).pages.at(-1)?.hasImage).toBe(false)
		expect((await uploadImage(id, added)).status).toBe(204)
		expect((await detail(id)).pages.at(-1)?.hasImage).toBe(true)
	})

	it('refuses a key the document does not have', async () => {
		const { id } = await created()
		const response = await SELF.fetch(`${base}/${id}/pages`, {
			method: 'POST',
			body: JSON.stringify({ afterPage: 9, count: 1 }),
			headers: { 'Content-Type': 'application/json' },
		})

		expect(response.status).toBe(404)
	})
})

function deletePage(id: string, page: number): Promise<Response> {
	return SELF.fetch(`${base}/${id}/pages/${page}`, { method: 'DELETE' })
}

describe('deleting a page', () => {
	it('takes it out of the order and closes the gap', async () => {
		const { id } = await created()

		expect((await deletePage(id, 2)).status).toBe(204)

		expect(await order(id)).toEqual([1, 3])
		expect((await detail(id)).document.pageCount).toBe(2)
	})

	it('deletes its image and its scans', async () => {
		const { id } = await created()
		await uploadImage(id, 2)
		await insertScan(id, 2, 'gone', 'page two')

		await deletePage(id, 2)

		expect(await env.DOCUMENTS.get(`documents/${id}/pages/2`)).toBeNull()
		const scans = await env.DB.prepare(
			'SELECT COUNT(*) AS n FROM document_scan WHERE document_id = ?',
		)
			.bind(id)
			.first<{ n: number }>()
		expect(scans?.n).toBe(0)
	})

	it('never hands a deleted key to a new page, since browsers cache images by key', async () => {
		const { id } = await created()
		await deletePage(id, 3)

		expect(await addPages(id, 2, 1)).toEqual([4])
	})

	it('lets a document emptied of pages take new ones', async () => {
		const { id } = await created('One page', 1)
		await deletePage(id, 1)

		expect(await addPages(id, null, 1)).toEqual([2])
		expect(await order(id)).toEqual([2])
	})

	it('refuses a page the document does not have', async () => {
		const { id } = await created()

		expect((await deletePage(id, 9)).status).toBe(404)
	})
})
