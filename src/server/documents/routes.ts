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
import { reasonFor } from '../../shared/failure'
import { jsonOf, paramsOf } from '../http'
import { scanImage } from '../llm/vision'

/**
 * The document library over D1 and R2 — `docs/documents.md`. One image per
 * page, and the PDF when there is one, sit in R2 under `documents/{id}/`; D1
 * lists them and holds every scan.
 *
 * A page's key (`page`) is what its image and scans are stored under, and its
 * `position` is its place in reading order. Every route takes keys.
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

/** Both counts are read from rows rather than stored, so no write path has to
 * keep a counter in step. */
const documentSelect = `
	SELECT d.id, d.title, d.created_at, d.updated_at,
		(SELECT COUNT(*) FROM document_page p WHERE p.document_id = d.id) AS page_count,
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

/** The two reads that make pages, for the caller to put in its own batch:
 * every page in reading order, or only the page `page` names. */
function pageStatements(
	env: Env,
	id: string,
	page?: number,
): [D1PreparedStatement, D1PreparedStatement] {
	const onePage = page === undefined ? '' : 'AND page = ?'
	const bind = page === undefined ? [id] : [id, page]

	return [
		env.DB.prepare(
			`SELECT page, chosen_scan_id, has_image FROM document_page
			WHERE document_id = ? ${onePage} ORDER BY position`,
		).bind(...bind),
		env.DB.prepare(
			`SELECT id, page, engine, text, input_tokens, output_tokens, created_at
			FROM document_scan WHERE document_id = ? ${onePage} ORDER BY created_at`,
		).bind(...bind),
	]
}

/** Joins the results of `pageStatements` into pages, with scans oldest first. */
function toPages(pages: D1Result, scans: D1Result): DocumentPage[] {
	const byPage = new Map<number, DocumentScan[]>()
	for (const row of scans.results as ScanRow[]) {
		const held = byPage.get(row.page)
		if (held === undefined) byPage.set(row.page, [toScan(row)])
		else held.push(toScan(row))
	}

	return (pages.results as PageRow[]).map((row) => ({
		page: row.page,
		hasImage: row.has_image === 1,
		chosenScanId: row.chosen_scan_id,
		scans: byPage.get(row.page) ?? [],
	}))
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

/**
 * Opens `count` page rows with no image right after the page with key
 * `afterPage`, or first when it is null, under keys taken from the document's
 * `next_page` counter. The first statement reads the first new key. The
 * statements must run in one batch, because each reads what the one before it
 * left.
 */
function openPages(env: Env, id: string, afterPage: number | null, count: number) {
	const anchor = `COALESCE((SELECT position FROM document_page WHERE document_id = ?1 AND page = ?2), 0)`

	return [
		env.DB.prepare('SELECT next_page AS first FROM document WHERE id = ?').bind(id),
		env.DB.prepare(
			`UPDATE document_page SET position = position + ?3
			WHERE document_id = ?1 AND position > ${anchor}`,
		).bind(id, afterPage, count),
		env.DB.prepare(
			`INSERT INTO document_page (document_id, page, position, has_image)
			WITH RECURSIVE n (k) AS (SELECT 1 UNION ALL SELECT k + 1 FROM n WHERE k < ?3)
			SELECT ?1, (SELECT next_page FROM document WHERE id = ?1) + k - 1, ${anchor} + k, 0 FROM n`,
		).bind(id, afterPage, count),
		env.DB.prepare('UPDATE document SET next_page = next_page + ? WHERE id = ?').bind(
			count,
			id,
		),
	] as const
}

/** The new keys, from the first statement of an `openPages` batch. */
function openedKeys(first: D1Result, count: number): number[] {
	const [row] = first.results as { first: number }[]

	return Array.from({ length: count }, (_, at) => row.first + at)
}

const touch = (env: Env, id: string, now = Date.now()) =>
	env.DB.prepare('UPDATE document SET updated_at = ? WHERE id = ?').bind(now, id)

export const documentIndex = new Hono<{ Bindings: Env }>()

	.get('/', async (c) => {
		const rows = await c.env.DB.prepare(
			`${documentSelect} ORDER BY d.updated_at DESC`,
		).all<DocumentRow>()

		return c.json({ documents: rows.results.map(toEntry) })
	})

	/** Opens the row and one row per page before any bytes arrive, so the upload
	 * can name its R2 keys by the id, and the reader can list a page whose image
	 * is still on its way. */
	.post('/', jsonOf(newDocumentSchema), async (c) => {
		const { title, pageCount } = c.req.valid('json')
		const now = Date.now()
		const id = crypto.randomUUID()

		await c.env.DB.batch([
			c.env.DB.prepare(
				'INSERT INTO document (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)',
			).bind(id, title, now, now),
			...openPages(c.env, id, null, pageCount),
		])

		const document: DocumentEntry = {
			id,
			title,
			pageCount,
			scannedCount: 0,
			createdAt: now,
			updatedAt: now,
		}
		return c.json({ document }, 201)
	})

	/** Every page and every scan in one answer — `documentDetailSchema` says why. */
	.get('/:id', documentParams, async (c) => {
		const { id } = c.req.valid('param')
		const [document, pages, scans] = await c.env.DB.batch([
			c.env.DB.prepare(`${documentSelect} WHERE d.id = ?`).bind(id),
			...pageStatements(c.env, id),
		])

		const row = (document.results as DocumentRow[])[0]
		if (row === undefined) return c.json(noDocument, 404)

		return c.json({ document: toEntry(row), pages: toPages(pages, scans) })
	})

	.patch('/:id', documentParams, jsonOf(documentEditSchema), async (c) => {
		const { id } = c.req.valid('param')
		const [, read] = await c.env.DB.batch([
			c.env.DB.prepare('UPDATE document SET title = ?, updated_at = ? WHERE id = ?').bind(
				c.req.valid('json').title,
				Date.now(),
				id,
			),
			c.env.DB.prepare(`${documentSelect} WHERE d.id = ?`).bind(id),
		])

		const row = (read.results as DocumentRow[])[0]
		if (row === undefined) return c.json(noDocument, 404)

		return c.json({ document: toEntry(row) })
	})

	.delete('/:id', documentParams, async (c) => {
		const { id } = c.req.valid('param')
		const removed = await c.env.DB.batch([
			c.env.DB.prepare('DELETE FROM document_scan WHERE document_id = ?').bind(id),
			c.env.DB.prepare('DELETE FROM document_page WHERE document_id = ?').bind(id),
			c.env.DB.prepare('DELETE FROM document WHERE id = ?').bind(id),
		])
		if (removed[2].meta.changes === 0) return c.json(noDocument, 404)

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
		const found = await c.env.DB.prepare('SELECT 1 FROM document WHERE id = ?')
			.bind(id)
			.first()
		if (found === null) return c.json(noDocument, 404)
		if (c.req.raw.body === null) return c.json({ error: 'The upload was empty.' }, 400)

		await c.env.DOCUMENTS.put(sourceKey(id), c.req.raw.body, {
			httpMetadata: { contentType: 'application/pdf' },
		})

		return c.body(null, 204)
	})

	.put('/:id/pages/:page/image', pageParams, async (c) => {
		const { id, page } = c.req.valid('param')
		const opened = await c.env.DB.prepare(
			'SELECT has_image FROM document_page WHERE document_id = ? AND page = ?',
		)
			.bind(id, page)
			.first<{ has_image: number }>()
		if (opened === null) return c.json(noPage, 404)
		// Refuses a second image under one key, because the image route tells
		// browsers to cache a page's image forever.
		if (opened.has_image === 1) {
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
		await c.env.DB.batch([
			c.env.DB.prepare(
				'UPDATE document_page SET has_image = 1 WHERE document_id = ? AND page = ?',
			).bind(id, page),
			touch(c.env, id),
		])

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
				// one key.
				'Cache-Control': 'private, max-age=86400, immutable',
			},
		})
	})

	/** Takes every page key in the new order, so a stale client cannot drop or
	 * double a page by sending a partial list. */
	.put('/:id/order', documentParams, jsonOf(pageOrderSchema), async (c) => {
		const { id } = c.req.valid('param')
		const { pages } = c.req.valid('json')

		const stored = await c.env.DB.prepare(
			'SELECT page FROM document_page WHERE document_id = ?',
		)
			.bind(id)
			.all<{ page: number }>()
		const keys = new Set(stored.results.map((row) => row.page))
		const sent = new Set(pages)
		if (
			keys.size === 0 ||
			sent.size !== pages.length ||
			sent.size !== keys.size ||
			pages.some((page) => !keys.has(page))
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
			).bind(JSON.stringify(pages), id),
			touch(c.env, id),
		])

		return c.body(null, 204)
	})

	/** Opens new pages with no image right after a page, and answers their keys
	 * for the client to store images under. */
	.post('/:id/pages', documentParams, jsonOf(newPagesSchema), async (c) => {
		const { id } = c.req.valid('param')
		const { afterPage, count } = c.req.valid('json')

		const found = await c.env.DB.prepare(
			`SELECT EXISTS (SELECT 1 FROM document WHERE id = ?1) AS document,
				EXISTS (SELECT 1 FROM document_page WHERE document_id = ?1 AND page = ?2) AS page`,
		)
			.bind(id, afterPage)
			.first<{ document: number; page: number }>()
		if (found?.document !== 1) return c.json(noDocument, 404)
		if (afterPage !== null && found.page !== 1) return c.json(noPage, 404)

		const [first] = await c.env.DB.batch([
			...openPages(c.env, id, afterPage, count),
			touch(c.env, id),
		])

		return c.json({ pages: openedKeys(first, count) }, 201)
	})

	/** Runs the model inside the request, because one page answers in seconds. A
	 * batch is the client calling this once per page. */
	.post('/:id/pages/:page/scans', pageParams, jsonOf(scanRequestSchema), async (c) => {
		const { id, page } = c.req.valid('param')
		const { engine } = c.req.valid('json')

		const object = await c.env.DOCUMENTS.get(imageKey(id, page))
		if (object === null) return c.json({ error: 'That page has no image yet.' }, 404)

		let result
		try {
			result = await scanImage(
				c.env,
				engine,
				await object.arrayBuffer(),
				object.httpMetadata?.contentType ?? 'image/jpeg',
			)
		} catch (error) {
			// Logs the reason and shows a fixed sentence, because a binding error can
			// carry a whole redirect chain with sign-in tokens in it.
			console.error('Page scan failed', { id, page, engine, reason: reasonFor(error) })
			return c.json({ error: 'The model did not read the page. Try again later.' }, 502)
		}

		const now = Date.now()
		const scanId = crypto.randomUUID()
		const [, , , pages, scans] = await c.env.DB.batch([
			c.env.DB.prepare(
				`INSERT INTO document_scan
				(id, document_id, page, engine, text, input_tokens, output_tokens, created_at)
				VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
			).bind(
				scanId,
				id,
				page,
				engine,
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
			).bind(scanId, id, page),
			touch(c.env, id, now),
			...pageStatements(c.env, id, page),
		])

		return c.json({ page: toPages(pages, scans)[0] }, 201)
	})

	/** Takes the page out of the document, closes up the order behind it, and
	 * deletes its image and scans. Its key is never handed out again. */
	.delete('/:id/pages/:page', pageParams, async (c) => {
		const { id, page } = c.req.valid('param')
		const removed = await c.env.DB.batch([
			// Closes the gap first, because it reads the position of the row the
			// next statement deletes.
			c.env.DB.prepare(
				`UPDATE document_page SET position = position - 1
				WHERE document_id = ?1 AND position >
					(SELECT position FROM document_page WHERE document_id = ?1 AND page = ?2)`,
			).bind(id, page),
			c.env.DB.prepare(
				'DELETE FROM document_scan WHERE document_id = ? AND page = ?',
			).bind(id, page),
			c.env.DB.prepare(
				'DELETE FROM document_page WHERE document_id = ? AND page = ?',
			).bind(id, page),
			touch(c.env, id),
		])
		if (removed[2].meta.changes === 0) return c.json(noPage, 404)

		await c.env.DOCUMENTS.delete(imageKey(id, page))

		return c.body(null, 204)
	})

	.patch('/:id/pages/:page', pageParams, jsonOf(pageChoiceSchema), async (c) => {
		const { id, page } = c.req.valid('param')
		const { chosenScanId } = c.req.valid('json')

		const [chosen, pages, scans] = await c.env.DB.batch([
			c.env.DB.prepare(
				`UPDATE document_page SET chosen_scan_id = ?
				WHERE document_id = ? AND page = ?
					AND EXISTS (SELECT 1 FROM document_scan WHERE id = ? AND document_id = ? AND page = ?)`,
			).bind(chosenScanId, id, page, chosenScanId, id, page),
			...pageStatements(c.env, id, page),
		])
		if (chosen.meta.changes === 0) {
			return c.json({ error: 'That scan does not belong to that page.' }, 404)
		}

		return c.json({ page: toPages(pages, scans)[0] })
	})
