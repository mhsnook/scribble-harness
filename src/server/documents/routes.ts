import { Hono } from 'hono'
import { z } from 'zod'

import {
	type DocumentEntry,
	type DocumentPage,
	type DocumentScan,
	documentEditSchema,
	newDocumentSchema,
	newPagesSchema,
	pageChoiceSchema,
	pageOrderSchema,
	type ScanEngine,
	scanRequestSchema,
} from '../../shared/document'
import { scanImage } from './scan'

/**
 * The document library over D1 and R2 — `docs/documents.md`. The PDF and one
 * image per page sit in R2 under `documents/{id}/`; D1 lists them and holds
 * every scan.
 */

type DocumentRow = {
	id: string
	title: string
	page_count: number
	scanned_count: number
	created_at: number
	updated_at: number
}

type PageRow = { page: number; chosen_scan_id: string | null; has_image: number }

type ScanRow = {
	id: string
	page: number
	engine: ScanEngine
	text: string
	input_tokens: number | null
	output_tokens: number | null
	created_at: number
}

const documentSelect = `
	SELECT d.id, d.title, d.page_count, d.created_at, d.updated_at,
		(SELECT COUNT(DISTINCT s.page) FROM document_scan s WHERE s.document_id = d.id) AS scanned_count
	FROM document d`

function toEntry(row: DocumentRow): DocumentEntry {
	return {
		id: row.id,
		title: row.title,
		pageCount: row.page_count,
		scannedCount: row.scanned_count,
		createdAt: row.created_at,
		updatedAt: row.updated_at,
	}
}

function toScan(row: ScanRow): DocumentScan {
	return {
		id: row.id,
		engine: row.engine,
		text: row.text,
		inputTokens: row.input_tokens,
		outputTokens: row.output_tokens,
		createdAt: row.created_at,
	}
}

const sourceKey = (id: string) => `documents/${id}/source.pdf`
const imageKey = (id: string, page: number) => `documents/${id}/pages/${page}`

/** Page images up to this size, which a 2,000px JPEG stays well under. */
const maxImageBytes = 8 * 1024 * 1024

/** Raster types only, because the image route serves what it stored from this
 * origin, and an SVG served that way runs its scripts as the app. */
const pageImageTypes = new Set(['image/jpeg', 'image/png', 'image/webp'])

type Ctx = { Bindings: Env }

async function readDocument(env: Env, id: string): Promise<DocumentEntry | null> {
	const row = await env.DB.prepare(`${documentSelect} WHERE d.id = ?`)
		.bind(id)
		.first<DocumentRow>()

	return row === null ? null : toEntry(row)
}

async function readPage(
	env: Env,
	id: string,
	page: number,
): Promise<DocumentPage | null> {
	const row = await env.DB.prepare(
		'SELECT page, chosen_scan_id, has_image FROM document_page WHERE document_id = ? AND page = ?',
	)
		.bind(id, page)
		.first<PageRow>()
	if (row === null) return null

	const scans = await env.DB.prepare(
		`SELECT id, page, engine, text, input_tokens, output_tokens, created_at
		FROM document_scan WHERE document_id = ? AND page = ? ORDER BY created_at`,
	)
		.bind(id, page)
		.all<ScanRow>()

	return {
		page,
		hasImage: row.has_image === 1,
		chosenScanId: row.chosen_scan_id,
		scans: scans.results.map(toScan),
	}
}

const pageParam = z.coerce.number().int().positive()

/** Opens `count` page rows with no image, keyed after the highest page key, at
 * positions `after + 1` onwards. The caller has already made room there. */
function openPages(env: Env, id: string, firstKey: number, after: number, count: number) {
	return env.DB.prepare(
		`INSERT INTO document_page (document_id, page, position, has_image)
		WITH RECURSIVE n (k) AS (SELECT 1 UNION ALL SELECT k + 1 FROM n WHERE k < ?)
		SELECT ?, ? + k - 1, ? + k, 0 FROM n`,
	).bind(count, id, firstKey, after)
}

export const documentIndex = new Hono<Ctx>()

	.get('/', async (c) => {
		const rows = await c.env.DB.prepare(
			`${documentSelect} ORDER BY d.updated_at DESC`,
		).all<DocumentRow>()

		return c.json({ documents: rows.results.map(toEntry) })
	})

	/** Opens the row and one row per page before any bytes arrive, so the upload
	 * can name its R2 keys by the id, and the reader can list a page whose image
	 * is still on its way. */
	.post('/', async (c) => {
		const sent = newDocumentSchema.safeParse(await c.req.json().catch(() => ({})))
		if (!sent.success) return c.json({ error: z.prettifyError(sent.error) }, 400)

		const now = Date.now()
		const id = crypto.randomUUID()
		await c.env.DB.batch([
			c.env.DB.prepare(
				'INSERT INTO document (id, title, page_count, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
			).bind(id, sent.data.title, sent.data.pageCount, now, now),
			openPages(c.env, id, 1, 0, sent.data.pageCount),
		])

		const document = await readDocument(c.env, id)
		if (document === null) return c.json({ error: 'The document was not created.' }, 500)

		return c.json({ document }, 201)
	})

	/** Every page and every scan in one answer — `documentDetailSchema` says why. */
	.get('/:id', async (c) => {
		const id = c.req.param('id')
		const document = await readDocument(c.env, id)
		if (document === null) return c.json({ error: 'No document carries that id.' }, 404)

		const [pages, scans] = await c.env.DB.batch([
			c.env.DB.prepare(
				'SELECT page, chosen_scan_id, has_image FROM document_page WHERE document_id = ? ORDER BY position',
			).bind(id),
			c.env.DB.prepare(
				`SELECT id, page, engine, text, input_tokens, output_tokens, created_at
				FROM document_scan WHERE document_id = ? ORDER BY created_at`,
			).bind(id),
		])

		const byPage = new Map<number, ScanRow[]>()
		for (const row of scans.results as ScanRow[]) {
			byPage.set(row.page, [...(byPage.get(row.page) ?? []), row])
		}

		const detail: DocumentPage[] = (pages.results as PageRow[]).map((row) => ({
			page: row.page,
			hasImage: row.has_image === 1,
			chosenScanId: row.chosen_scan_id,
			scans: (byPage.get(row.page) ?? []).map(toScan),
		}))

		return c.json({ document, pages: detail })
	})

	.patch('/:id', async (c) => {
		const sent = documentEditSchema.safeParse(await c.req.json().catch(() => ({})))
		if (!sent.success) return c.json({ error: z.prettifyError(sent.error) }, 400)

		const id = c.req.param('id')
		const renamed = await c.env.DB.prepare(
			'UPDATE document SET title = ?, updated_at = ? WHERE id = ?',
		)
			.bind(sent.data.title, Date.now(), id)
			.run()
		if (renamed.meta.changes === 0) {
			return c.json({ error: 'No document carries that id.' }, 404)
		}

		return c.json({ document: await readDocument(c.env, id) })
	})

	.delete('/:id', async (c) => {
		const id = c.req.param('id')
		const removed = await c.env.DB.batch([
			c.env.DB.prepare('DELETE FROM document_scan WHERE document_id = ?').bind(id),
			c.env.DB.prepare('DELETE FROM document_page WHERE document_id = ?').bind(id),
			c.env.DB.prepare('DELETE FROM document WHERE id = ?').bind(id),
		])
		if (removed[2].meta.changes === 0) {
			return c.json({ error: 'No document carries that id.' }, 404)
		}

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

	.put('/:id/source', async (c) => {
		const id = c.req.param('id')
		if ((await readDocument(c.env, id)) === null) {
			return c.json({ error: 'No document carries that id.' }, 404)
		}
		if (c.req.raw.body === null) return c.json({ error: 'The upload was empty.' }, 400)

		await c.env.DOCUMENTS.put(sourceKey(id), c.req.raw.body, {
			httpMetadata: { contentType: 'application/pdf' },
		})

		return c.body(null, 204)
	})

	.get('/:id/source', async (c) => {
		const object = await c.env.DOCUMENTS.get(sourceKey(c.req.param('id')))
		if (object === null)
			return c.json({ error: 'No PDF is stored for that document.' }, 404)

		return new Response(object.body, {
			headers: {
				'Content-Type': 'application/pdf',
				'Cache-Control': 'private, max-age=3600',
			},
		})
	})

	.put('/:id/pages/:page/image', async (c) => {
		const id = c.req.param('id')
		const page = pageParam.safeParse(c.req.param('page'))
		if (!page.success) return c.json({ error: 'Pages are numbered from 1.' }, 400)
		const opened = await c.env.DB.prepare(
			'SELECT has_image FROM document_page WHERE document_id = ? AND page = ?',
		)
			.bind(id, page.data)
			.first<{ has_image: number }>()
		if (opened === null) return c.json({ error: 'That document has no such page.' }, 404)
		// Refuses a second image under one key, because the image route tells
		// browsers to cache a page's image forever.
		if (opened.has_image === 1) {
			return c.json({ error: 'That page already has its image.' }, 409)
		}

		const contentType = c.req.header('Content-Type') ?? ''
		if (!pageImageTypes.has(contentType)) {
			return c.json({ error: 'A page image is sent as JPEG, PNG or WebP.' }, 400)
		}
		if (Number(c.req.header('Content-Length') ?? 0) > maxImageBytes) {
			return c.json({ error: 'A page image is between 1 byte and 8 MB.' }, 413)
		}
		const bytes = await c.req.arrayBuffer()
		if (bytes.byteLength === 0 || bytes.byteLength > maxImageBytes) {
			return c.json({ error: 'A page image is between 1 byte and 8 MB.' }, 400)
		}

		await c.env.DOCUMENTS.put(imageKey(id, page.data), bytes, {
			httpMetadata: { contentType },
		})
		await c.env.DB.batch([
			c.env.DB.prepare(
				'UPDATE document_page SET has_image = 1 WHERE document_id = ? AND page = ?',
			).bind(id, page.data),
			c.env.DB.prepare('UPDATE document SET updated_at = ? WHERE id = ?').bind(
				Date.now(),
				id,
			),
		])

		return c.body(null, 204)
	})

	/** Takes every page key in the new order, so a stale client cannot drop or
	 * double a page by sending a partial list. */
	.put('/:id/order', async (c) => {
		const id = c.req.param('id')
		const sent = pageOrderSchema.safeParse(await c.req.json().catch(() => ({})))
		if (!sent.success) return c.json({ error: z.prettifyError(sent.error) }, 400)

		const stored = await c.env.DB.prepare(
			'SELECT page FROM document_page WHERE document_id = ?',
		)
			.bind(id)
			.all<{ page: number }>()
		const keys = new Set(stored.results.map((row) => row.page))
		const sentKeys = new Set(sent.data.pages)
		if (
			keys.size === 0 ||
			sentKeys.size !== sent.data.pages.length ||
			sentKeys.size !== keys.size ||
			sent.data.pages.some((page) => !keys.has(page))
		) {
			return c.json(
				{ error: 'The new order names every page of the document once.' },
				409,
			)
		}

		await c.env.DB.batch([
			c.env.DB.prepare(
				`UPDATE document_page
				SET position = (SELECT key + 1 FROM json_each(?) WHERE value = document_page.page)
				WHERE document_id = ?`,
			).bind(JSON.stringify(sent.data.pages), id),
			c.env.DB.prepare('UPDATE document SET updated_at = ? WHERE id = ?').bind(
				Date.now(),
				id,
			),
		])

		return c.body(null, 204)
	})

	/** Opens new pages with no image at a place in the order, and answers their
	 * keys for the client to store images under. */
	.post('/:id/pages', async (c) => {
		const id = c.req.param('id')
		const sent = newPagesSchema.safeParse(await c.req.json().catch(() => ({})))
		if (!sent.success) return c.json({ error: z.prettifyError(sent.error) }, 400)

		const held = await c.env.DB.prepare(
			'SELECT COUNT(*) AS count, COALESCE(MAX(page), 0) AS last FROM document_page WHERE document_id = ?',
		)
			.bind(id)
			.first<{ count: number; last: number }>()
		if ((await readDocument(c.env, id)) === null || held === null) {
			return c.json({ error: 'No document carries that id.' }, 404)
		}
		const { after, count } = sent.data
		if (after > held.count) {
			return c.json({ error: `The document has ${held.count} pages.` }, 400)
		}

		try {
			await c.env.DB.batch([
				c.env.DB.prepare(
					'UPDATE document_page SET position = position + ? WHERE document_id = ? AND position > ?',
				).bind(count, id, after),
				openPages(c.env, id, held.last + 1, after, count),
				c.env.DB.prepare(
					'UPDATE document SET page_count = page_count + ?, updated_at = ? WHERE id = ?',
				).bind(count, Date.now(), id),
			])
		} catch {
			// The batch rolls back whole. It fails here when another request took
			// the same new keys between the read above and this write.
			return c.json({ error: 'The document changed while adding pages. Try again.' }, 409)
		}

		const pages = Array.from({ length: count }, (_, at) => held.last + 1 + at)
		return c.json({ pages }, 201)
	})

	.get('/:id/pages/:page/image', async (c) => {
		const page = pageParam.safeParse(c.req.param('page'))
		if (!page.success) return c.json({ error: 'Pages are numbered from 1.' }, 400)

		const object = await c.env.DOCUMENTS.get(imageKey(c.req.param('id'), page.data))
		if (object === null) return c.json({ error: 'That page has no image yet.' }, 404)

		return new Response(object.body, {
			headers: {
				'Content-Type': object.httpMetadata?.contentType ?? 'image/jpeg',
				'X-Content-Type-Options': 'nosniff',
				// Immutable, because the upload route refuses a second image under
				// one key.
				'Cache-Control': 'private, max-age=86400, immutable',
			},
		})
	})

	/** Runs the model inside the request, because one page answers in seconds. A
	 * batch is the client calling this once per page. */
	.post('/:id/pages/:page/scans', async (c) => {
		const id = c.req.param('id')
		const page = pageParam.safeParse(c.req.param('page'))
		if (!page.success) return c.json({ error: 'Pages are numbered from 1.' }, 400)

		const sent = scanRequestSchema.safeParse(await c.req.json().catch(() => ({})))
		if (!sent.success) return c.json({ error: z.prettifyError(sent.error) }, 400)

		const object = await c.env.DOCUMENTS.get(imageKey(id, page.data))
		if (object === null) return c.json({ error: 'That page has no image yet.' }, 404)

		let result
		try {
			result = await scanImage(
				c.env.AI,
				sent.data.engine,
				await object.arrayBuffer(),
				object.httpMetadata?.contentType ?? 'image/jpeg',
			)
		} catch (error) {
			const reason = error instanceof Error ? error.message : String(error)
			console.error('Page scan failed', { id, page: page.data, reason })
			// Cut short, because a binding error can carry a whole redirect chain,
			// sign-in tokens included, and the reader shows this text as is.
			const shown = reason.length > 200 ? `${reason.slice(0, 200)}…` : reason
			return c.json({ error: `The model did not read the page. ${shown}` }, 502)
		}

		const now = Date.now()
		const scanId = crypto.randomUUID()
		await c.env.DB.batch([
			c.env.DB.prepare(
				`INSERT INTO document_scan
				(id, document_id, page, engine, text, input_tokens, output_tokens, created_at)
				VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
			).bind(
				scanId,
				id,
				page.data,
				sent.data.engine,
				result.text,
				result.inputTokens,
				result.outputTokens,
				now,
			),
			// The first scan becomes the shown one, and a later scan leaves the
			// writer's choice alone.
			c.env.DB.prepare(
				`UPDATE document_page SET chosen_scan_id = ?
				WHERE document_id = ? AND page = ? AND chosen_scan_id IS NULL`,
			).bind(scanId, id, page.data),
			c.env.DB.prepare('UPDATE document SET updated_at = ? WHERE id = ?').bind(now, id),
		])

		const stored = await readPage(c.env, id, page.data)
		return c.json({ page: stored }, 201)
	})

	.patch('/:id/pages/:page', async (c) => {
		const id = c.req.param('id')
		const page = pageParam.safeParse(c.req.param('page'))
		if (!page.success) return c.json({ error: 'Pages are numbered from 1.' }, 400)

		const sent = pageChoiceSchema.safeParse(await c.req.json().catch(() => ({})))
		if (!sent.success) return c.json({ error: z.prettifyError(sent.error) }, 400)

		const chosen = await c.env.DB.prepare(
			`UPDATE document_page SET chosen_scan_id = ?
			WHERE document_id = ? AND page = ?
				AND EXISTS (SELECT 1 FROM document_scan WHERE id = ? AND document_id = ? AND page = ?)`,
		)
			.bind(sent.data.chosenScanId, id, page.data, sent.data.chosenScanId, id, page.data)
			.run()
		if (chosen.meta.changes === 0) {
			return c.json({ error: 'That scan does not belong to that page.' }, 404)
		}

		return c.json({ page: await readPage(c.env, id, page.data) })
	})
