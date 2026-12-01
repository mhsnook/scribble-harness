import { Hono } from 'hono'
import { getServerByName } from 'partyserver'
import { z } from 'zod'

import {
	type DocumentEntry,
	documentEditSchema,
	newDocumentSchema,
	newPagesSchema,
	pageEditSchema,
	pageMoveSchema,
	scanRequestSchema,
} from '../../shared/document'
import { jsonOf, paramsOf } from '../http'

/**
 * The document library over D1, R2 and one Document Room per document —
 * `docs/documents.md`. D1 holds the index the list reads. Each room holds its
 * document's pages, scans and scan jobs, and the client reads those over the
 * room's party-db socket, so a route that changes them answers with no body
 * and lets the sync carry the result.
 */

type DocumentRow = {
	id: string
	title: string
	page_count: number
	scanned_count: number
	scanning_count: number
	created_at: number
	updated_at: number
}

const columns =
	'id, title, page_count, scanned_count, scanning_count, created_at, updated_at'

function toEntry(row: DocumentRow): DocumentEntry {
	return {
		id: row.id,
		title: row.title,
		pageCount: row.page_count,
		scannedCount: row.scanned_count,
		scanningCount: row.scanning_count,
		createdAt: row.created_at,
		updatedAt: row.updated_at,
	}
}

const sourceKey = (id: string) => `documents/${id}/source.pdf`
const imageKey = (id: string, page: number) => `documents/${id}/pages/${page}`

/** Page images up to this size, which a 2,000px JPEG stays well under. */
const maxImageBytes = 8 * 1024 * 1024

/** Raster types only, because the image route serves what it stored from this
 * origin, and an SVG served that way runs its scripts as the app. */
const pageImageTypes = new Set(['image/jpeg', 'image/png', 'image/webp'])

const documentParams = paramsOf(z.object({ id: z.string().min(1) }))
const pageParams = paramsOf(
	z.object({ id: z.string().min(1), page: z.coerce.number().int().positive() }),
)

const noDocument = { error: 'No document carries that id.' }
const noPage = { error: 'That document has no such page.' }

async function readEntry(env: Env, id: string): Promise<DocumentEntry | null> {
	const row = await env.DB.prepare(`SELECT ${columns} FROM document WHERE id = ?`)
		.bind(id)
		.first<DocumentRow>()

	return row === null ? null : toEntry(row)
}

/** The document's room, or null when D1 has no such document, so a stray id
 * never wakes an empty room. */
async function roomOf(env: Env, id: string) {
	const found = await env.DB.prepare('SELECT 1 FROM document WHERE id = ?')
		.bind(id)
		.first()

	return found === null ? null : getServerByName(env.DocumentRoom, id)
}

export const documentIndex = new Hono<{ Bindings: Env }>()

	.get('/', async (c) => {
		const rows = await c.env.DB.prepare(
			`SELECT ${columns} FROM document ORDER BY updated_at DESC`,
		).all<DocumentRow>()

		return c.json({ documents: rows.results.map(toEntry) })
	})

	/** Opens the index row and the room's pages before any bytes arrive, so the
	 * upload can name its R2 keys and the reader can list a page whose image is
	 * still on its way. */
	.post('/', jsonOf(newDocumentSchema), async (c) => {
		const { title, pageCount } = c.req.valid('json')
		const now = Date.now()
		const id = crypto.randomUUID()

		await c.env.DB.prepare(
			`INSERT INTO document (id, title, page_count, scanned_count, scanning_count, created_at, updated_at)
			VALUES (?, ?, 0, 0, 0, ?, ?)`,
		)
			.bind(id, title, now, now)
			.run()
		const room = await getServerByName(c.env.DocumentRoom, id)
		await room.openPages(null, pageCount)

		const document = await readEntry(c.env, id)
		return c.json({ document }, 201)
	})

	.get('/:id', documentParams, async (c) => {
		const document = await readEntry(c.env, c.req.valid('param').id)
		if (document === null) return c.json(noDocument, 404)

		return c.json({ document })
	})

	.patch('/:id', documentParams, jsonOf(documentEditSchema), async (c) => {
		const { id } = c.req.valid('param')
		await c.env.DB.prepare('UPDATE document SET title = ?, updated_at = ? WHERE id = ?')
			.bind(c.req.valid('json').title, Date.now(), id)
			.run()

		const document = await readEntry(c.env, id)
		if (document === null) return c.json(noDocument, 404)

		return c.json({ document })
	})

	.delete('/:id', documentParams, async (c) => {
		const { id } = c.req.valid('param')
		const room = await roomOf(c.env, id)
		if (room === null) return c.json(noDocument, 404)

		await room.destroy()
		await c.env.DB.prepare('DELETE FROM document WHERE id = ?').bind(id).run()

		// R2 `delete` takes at most 1,000 keys a call, and `list` returns at most
		// 1,000 a page, so one delete per page of the listing stays inside both.
		let cursor: string | undefined
		do {
			const listed = await c.env.DOCUMENTS.list({ prefix: `documents/${id}/`, cursor })
			if (listed.objects.length > 0) {
				await c.env.DOCUMENTS.delete(listed.objects.map((object) => object.key))
			}
			cursor = listed.truncated ? listed.cursor : undefined
		} while (cursor !== undefined)

		return c.body(null, 204)
	})

	/** Kept for a later viewer or export. Nothing reads it back yet. */
	.put('/:id/source', documentParams, async (c) => {
		const { id } = c.req.valid('param')
		if ((await roomOf(c.env, id)) === null) return c.json(noDocument, 404)
		if (c.req.raw.body === null) return c.json({ error: 'The upload was empty.' }, 400)

		await c.env.DOCUMENTS.put(sourceKey(id), c.req.raw.body, {
			httpMetadata: { contentType: 'application/pdf' },
		})

		return c.body(null, 204)
	})

	.put('/:id/pages/:page/image', pageParams, async (c) => {
		const { id, page } = c.req.valid('param')
		const room = await roomOf(c.env, id)
		if (room === null) return c.json(noDocument, 404)

		const state = await room.imageState(page)
		if (state === 'no such page') return c.json(noPage, 404)
		// Refuses a second image under one key, because the image route tells
		// browsers to cache a page's image forever.
		if (state === 'has image') {
			return c.json({ error: 'That page already has its image.' }, 409)
		}

		const contentType = c.req.header('Content-Type') ?? ''
		if (!pageImageTypes.has(contentType)) {
			return c.json({ error: 'A page image is sent as JPEG, PNG or WebP.' }, 400)
		}
		const tooLarge = { error: 'A page image is between 1 byte and 8 MB.' }
		if (Number(c.req.header('Content-Length') ?? 0) > maxImageBytes) {
			return c.json(tooLarge, 413)
		}
		const bytes = await c.req.arrayBuffer()
		if (bytes.byteLength === 0 || bytes.byteLength > maxImageBytes) {
			return c.json(tooLarge, 400)
		}

		await c.env.DOCUMENTS.put(imageKey(id, page), bytes, {
			httpMetadata: { contentType },
		})
		await room.markImage(page)

		return c.body(null, 204)
	})

	.get('/:id/pages/:page/image', pageParams, async (c) => {
		const { id, page } = c.req.valid('param')
		const object = await c.env.DOCUMENTS.get(imageKey(id, page))
		if (object === null) return c.json({ error: 'That page has no image yet.' }, 404)

		return new Response(object.body, {
			headers: {
				'Content-Type': object.httpMetadata?.contentType ?? 'image/jpeg',
				'X-Content-Type-Options': 'nosniff',
				// Immutable, because the upload route refuses a second image under
				// one key and the room never hands a deleted page's key out again.
				'Cache-Control': 'private, max-age=86400, immutable',
			},
		})
	})

	.post('/:id/move', documentParams, jsonOf(pageMoveSchema), async (c) => {
		const room = await roomOf(c.env, c.req.valid('param').id)
		if (room === null) return c.json(noDocument, 404)

		const { page, afterPage } = c.req.valid('json')
		if ((await room.movePage(page, afterPage)) === 'no such page') {
			return c.json(noPage, 404)
		}

		return c.body(null, 204)
	})

	/** Opens new pages with no image right after a page, and answers their keys
	 * for the client to store images under. */
	.post('/:id/pages', documentParams, jsonOf(newPagesSchema), async (c) => {
		const room = await roomOf(c.env, c.req.valid('param').id)
		if (room === null) return c.json(noDocument, 404)

		const { afterPage, count } = c.req.valid('json')
		const pages = await room.openPages(afterPage, count)
		if (pages === 'no such page') return c.json(noPage, 404)

		return c.json({ pages }, 201)
	})

	/** Takes the page out of the document and deletes its image, scans and job. */
	.delete('/:id/pages/:page', pageParams, async (c) => {
		const { id, page } = c.req.valid('param')
		const room = await roomOf(c.env, id)
		if (room === null) return c.json(noDocument, 404)

		if ((await room.deletePage(page)) === 'no such page') return c.json(noPage, 404)

		return c.body(null, 204)
	})

	/** Changes the scan a page shows, its name, or both. */
	.patch('/:id/pages/:page', pageParams, jsonOf(pageEditSchema), async (c) => {
		const { id, page } = c.req.valid('param')
		const room = await roomOf(c.env, id)
		if (room === null) return c.json(noDocument, 404)

		const edited = await room.editPage(page, c.req.valid('json'))
		if (edited === 'no such page') return c.json(noPage, 404)
		if (edited === 'no such scan') {
			return c.json({ error: 'That scan does not belong to that page.' }, 404)
		}

		return c.body(null, 204)
	})

	/** Queues pages for the room to scan. The scans run in the room, so the
	 * writer can leave, and every open tab sees them land. */
	.post('/:id/scans', documentParams, jsonOf(scanRequestSchema), async (c) => {
		const room = await roomOf(c.env, c.req.valid('param').id)
		if (room === null) return c.json(noDocument, 404)

		const { pages, engine } = c.req.valid('json')
		const queued = await room.requestScans(pages, engine)

		return c.json({ queued }, 202)
	})

	/** Drops the waiting scans. Scans already running finish. */
	.post('/:id/scans/stop', documentParams, async (c) => {
		const room = await roomOf(c.env, c.req.valid('param').id)
		if (room === null) return c.json(noDocument, 404)

		await room.stopScans()

		return c.body(null, 204)
	})
