import { PartyDbServer } from 'party-db/server'

import type { PageEdit, ScanEngine } from '../../shared/document'
import {
	documentCollections,
	type PageRow,
	type ScanJobRow,
} from '../../shared/document-sync'
import { reasonFor } from '../../shared/failure'
import { type ScanResult, scanImage } from '../llm/vision'

/**
 * One document's pages, scans and scan jobs, synced to every open tab by
 * party-db — `docs/documents.md`. The room is the only writer of these
 * tables, and of its document's counts on the D1 index row.
 *
 * Scans run here, off an alarm, so a batch keeps going when the writer leaves
 * the screen, reloads, or closes the tab, and every viewer sees the same
 * progress.
 */

/** Scans in flight at once. Each is one model call of a few seconds. */
const scanLanes = 2

/** Jobs one alarm runs before it hands over to the next, so one wake never
 * runs long enough to meet the alarm's wall-clock limit. */
const jobsPerAlarm = 20

const imageKey = (id: string, page: number) => `documents/${id}/pages/${page}`

export class DocumentRoom extends PartyDbServer<Env> {
	collections = documentCollections
	oplogRetention = 200

	/** Pages a lane has taken. A lane claims its job here, synchronously, before
	 * the commit that marks it running, because the other lane reads the queue
	 * during that commit's await and would take the same job. */
	private claimed = new Set<number>()

	/** The model call, kept on the instance so a test can script it, because
	 * Workers AI is a remote-only binding and tests run without it. */
	scanner = (
		engine: ScanEngine,
		image: ArrayBuffer,
		contentType: string,
	): Promise<ScanResult> => scanImage(this.env, engine, image, contentType)

	private rows<T extends Record<string, SqlStorageValue>>(
		query: string,
		...bindings: unknown[]
	) {
		return this.ctx.storage.sql.exec<T>(query, ...bindings).toArray()
	}

	async onStart(): Promise<void> {
		// Positions are REAL so a page can go between two others without renumbering
		// the rest; reading order is ORDER BY position.
		this.rows(`
			CREATE TABLE IF NOT EXISTS page (
				seq INTEGER PRIMARY KEY AUTOINCREMENT,
				page INTEGER NOT NULL UNIQUE,
				position REAL NOT NULL,
				has_image INTEGER NOT NULL,
				chosen_scan_id TEXT,
				label TEXT
			)
		`)
		this.rows(`
			CREATE TABLE IF NOT EXISTS scan (
				seq INTEGER PRIMARY KEY AUTOINCREMENT,
				id TEXT NOT NULL UNIQUE,
				page INTEGER NOT NULL,
				engine TEXT NOT NULL,
				text TEXT NOT NULL,
				input_tokens INTEGER,
				output_tokens INTEGER,
				reasoning_tokens INTEGER,
				finish_reason TEXT,
				created_at INTEGER NOT NULL
			)
		`)
		this.rows(`
			CREATE TABLE IF NOT EXISTS scan_job (
				seq INTEGER PRIMARY KEY AUTOINCREMENT,
				page INTEGER NOT NULL UNIQUE,
				engine TEXT NOT NULL,
				state TEXT NOT NULL,
				failure TEXT,
				created_at INTEGER NOT NULL
			)
		`)
		// `next_page` is the key the next new page takes. Keys come from this
		// counter rather than from the highest key in use, so a deleted page's key is
		// never handed out again; the image route caches an image by its key forever.
		this.rows(
			`CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value INTEGER NOT NULL)`,
		)

		this.rows(`INSERT OR IGNORE INTO meta (key, value) VALUES ('next_page', 1)`)
		await super.onStart()

		// A job reads `running` at wake only when a restart cut its scan off, so it
		// goes back in the queue.
		this.rows(`UPDATE scan_job SET state = 'queued' WHERE state = 'running'`)
		if (this.rows(`SELECT 1 FROM scan_job WHERE state = 'queued' LIMIT 1`).length > 0) {
			await this.ctx.storage.setAlarm(Date.now())
		}
	}

	/** Refuses party-db write POSTs, because every write here has side effects
	 * in R2 or D1 and goes through the methods below. */
	async onRequest(request: Request): Promise<Response> {
		if (request.method === 'POST') {
			return Response.json(
				{ error: 'This document accepts no client collection writes.' },
				{ status: 403 },
			)
		}
		return super.onRequest(request)
	}

	/** Every page row, in reading order. */
	private pages(): PageRow[] {
		return this.rows<PageRow>('SELECT * FROM page ORDER BY position')
	}

	private page(key: number): PageRow | undefined {
		return this.rows<PageRow>('SELECT * FROM page WHERE page = ?', key)[0]
	}

	/**
	 * Opens `count` pages with no image right after the page with key `afterPage`,
	 * or first when it is null, and answers their keys. New positions fall
	 * between the anchor and the page after it, so no other page moves.
	 */
	async openPages(
		afterPage: number | null,
		count: number,
	): Promise<number[] | 'no such page'> {
		const order = this.pages()
		const at = afterPage === null ? -1 : order.findIndex((row) => row.page === afterPage)
		if (afterPage !== null && at === -1) return 'no such page'

		const low = at === -1 ? 0 : order[at].position
		const high = order[at + 1]?.position ?? low + count + 1
		const first = this.rows<{ value: number }>(
			`SELECT value FROM meta WHERE key = 'next_page'`,
		)[0].value
		const keys = Array.from({ length: count }, (_, index) => first + index)

		this.rows(`UPDATE meta SET value = ? WHERE key = 'next_page'`, first + count)
		await this.commit([
			{
				channel: 'page',
				ops: keys.map((page, index) => ({
					type: 'insert' as const,
					value: {
						page,
						position: low + ((high - low) * (index + 1)) / (count + 1),
						has_image: 0,
						chosen_scan_id: null,
						label: null,
					},
				})),
			},
		])
		await this.writeCounts()

		return keys
	}

	/** Whether the page is open and still waits for its image. */
	imageState(key: number): 'no such page' | 'has image' | 'waiting' {
		const row = this.page(key)
		if (row === undefined) return 'no such page'
		return row.has_image === 1 ? 'has image' : 'waiting'
	}

	async markImage(key: number): Promise<void> {
		await this.commit([
			{ channel: 'page', ops: [{ type: 'update', value: { page: key, has_image: 1 } }] },
		])
	}

	/** Moves one page to right after `afterPage`, or first when it is null. */
	async movePage(
		key: number,
		afterPage: number | null,
	): Promise<'moved' | 'no such page'> {
		const order = this.pages().filter((row) => row.page !== key)
		if (order.length === this.pages().length) return 'no such page'
		const at = afterPage === null ? -1 : order.findIndex((row) => row.page === afterPage)
		if (afterPage !== null && at === -1) return 'no such page'

		const low = at === -1 ? (order[0]?.position ?? 1) - 1 : order[at].position
		const high = order[at + 1]?.position ?? low + 2
		await this.commit([
			{
				channel: 'page',
				ops: [{ type: 'update', value: { page: key, position: (low + high) / 2 } }],
			},
		])

		return 'moved'
	}

	/** Takes a page out with its scans and job, and deletes its image. */
	async deletePage(key: number): Promise<'deleted' | 'no such page'> {
		if (this.page(key) === undefined) return 'no such page'
		const scans = this.rows<{ id: string }>('SELECT id FROM scan WHERE page = ?', key)
		const job = this.rows('SELECT 1 FROM scan_job WHERE page = ?', key)

		await this.commit([
			{ channel: 'page', ops: [{ type: 'delete', value: { page: key } }] },
			...(scans.length === 0
				? []
				: [
						{
							channel: 'scan',
							ops: scans.map(({ id }) => ({ type: 'delete' as const, value: { id } })),
						},
					]),
			...(job.length === 0
				? []
				: [
						{
							channel: 'scan_job',
							ops: [{ type: 'delete' as const, value: { page: key } }],
						},
					]),
		])
		await this.env.DOCUMENTS.delete(imageKey(this.name, key))
		await this.writeCounts()

		return 'deleted'
	}

	/** Changes the scan a page shows, its name, or both. An empty name clears it. */
	async editPage(
		key: number,
		edit: PageEdit,
	): Promise<'edited' | 'no such page' | 'no such scan'> {
		if (this.page(key) === undefined) return 'no such page'
		if (
			edit.chosenScanId !== undefined &&
			this.rows('SELECT 1 FROM scan WHERE id = ? AND page = ?', edit.chosenScanId, key)
				.length === 0
		) {
			return 'no such scan'
		}

		const value: Partial<PageRow> & { page: number } = { page: key }
		if (edit.chosenScanId !== undefined) value.chosen_scan_id = edit.chosenScanId
		if (edit.label !== undefined) value.label = edit.label === '' ? null : edit.label
		await this.commit([{ channel: 'page', ops: [{ type: 'update', value }] }])

		return 'edited'
	}

	/**
	 * Queues the pages that have an image, skipping any already queued or running,
	 * and requeues a failed one. Answers how many it queued.
	 */
	async requestScans(keys: readonly number[], engine: ScanEngine): Promise<number> {
		const ready = new Set(
			this.pages()
				.filter((row) => row.has_image === 1)
				.map((row) => row.page),
		)
		const jobs = new Map(
			this.rows<ScanJobRow>('SELECT * FROM scan_job').map((job) => [job.page, job]),
		)
		const now = Date.now()

		const ops = keys
			.filter(
				(page) =>
					ready.has(page) &&
					jobs.get(page)?.state !== 'queued' &&
					jobs.get(page)?.state !== 'running',
			)
			.map((page) => ({
				type: jobs.has(page) ? ('update' as const) : ('insert' as const),
				value: { page, engine, state: 'queued' as const, failure: null, created_at: now },
			}))
		if (ops.length === 0) return 0

		await this.commit([{ channel: 'scan_job', ops }])
		await this.writeCounts()
		await this.ctx.storage.setAlarm(Date.now())

		return ops.length
	}

	/** Drops the queued jobs and leaves running ones to finish. */
	async stopScans(): Promise<void> {
		const queued = this.rows<{ page: number }>(
			`SELECT page FROM scan_job WHERE state = 'queued'`,
		)
		if (queued.length === 0) return

		await this.commit([
			{
				channel: 'scan_job',
				ops: queued.map(({ page }) => ({ type: 'delete' as const, value: { page } })),
			},
		])
		await this.writeCounts()
	}

	/** Runs queued jobs, a few at a time, and sets the next alarm while any are
	 * left. */
	async onAlarm(): Promise<void> {
		let budget = jobsPerAlarm
		const lane = async () => {
			while (budget > 0) {
				const job = this.rows<ScanJobRow>(
					`SELECT * FROM scan_job WHERE state = 'queued' ORDER BY created_at, seq`,
				).find((queued) => !this.claimed.has(queued.page))
				if (job === undefined) return
				this.claimed.add(job.page)
				budget -= 1
				try {
					await this.commit([
						{
							channel: 'scan_job',
							ops: [{ type: 'update', value: { page: job.page, state: 'running' } }],
						},
					])
					await this.runJob(job)
				} finally {
					this.claimed.delete(job.page)
				}
			}
		}
		await Promise.all(Array.from({ length: scanLanes }, lane))
		await this.writeCounts()

		if (this.rows(`SELECT 1 FROM scan_job WHERE state = 'queued' LIMIT 1`).length > 0) {
			await this.ctx.storage.setAlarm(Date.now())
		}
	}

	private async runJob(job: ScanJobRow): Promise<void> {
		const object = await this.env.DOCUMENTS.get(imageKey(this.name, job.page))
		if (object === null) return this.failJob(job.page, 'That page has no image yet.')

		let result: ScanResult
		try {
			result = await this.scanner(
				job.engine,
				await object.arrayBuffer(),
				object.httpMetadata?.contentType ?? 'image/jpeg',
			)
		} catch (error) {
			// Logs the reason and shows a fixed sentence, because a binding error can
			// carry a whole redirect chain with sign-in tokens in it.
			console.error('Page scan failed', {
				id: this.name,
				page: job.page,
				reason: reasonFor(error),
			})
			return this.failJob(job.page, 'The model did not read the page. Try again later.')
		}

		// The page may have been deleted while its scan ran.
		const page = this.page(job.page)
		if (page === undefined) return

		const scan = {
			id: crypto.randomUUID(),
			page: job.page,
			engine: job.engine,
			text: result.text,
			input_tokens: result.inputTokens,
			output_tokens: result.outputTokens,
			reasoning_tokens: result.reasoningTokens,
			finish_reason: result.finishReason,
			created_at: Date.now(),
		}
		await this.commit([
			{ channel: 'scan', ops: [{ type: 'insert', value: scan }] },
			// The first scan becomes the shown one, and a later scan leaves the
			// writer's choice alone.
			...(page.chosen_scan_id === null
				? [
						{
							channel: 'page',
							ops: [
								{
									type: 'update' as const,
									value: { page: job.page, chosen_scan_id: scan.id },
								},
							],
						},
					]
				: []),
			{ channel: 'scan_job', ops: [{ type: 'delete', value: { page: job.page } }] },
		])
	}

	private async failJob(page: number, failure: string): Promise<void> {
		if (this.page(page) === undefined) return
		await this.commit([
			{
				channel: 'scan_job',
				ops: [{ type: 'update', value: { page, state: 'failed', failure } }],
			},
		])
	}

	/** Copies this document's counts onto its D1 index row, which the library
	 * list reads without opening every room. */
	private async writeCounts(): Promise<void> {
		const [counts] = this.rows<{ pages: number; scanned: number; scanning: number }>(`
			SELECT
				(SELECT COUNT(*) FROM page) AS pages,
				(SELECT COUNT(DISTINCT page) FROM scan) AS scanned,
				(SELECT COUNT(*) FROM scan_job WHERE state IN ('queued', 'running')) AS scanning
		`)
		await this.env.DB.prepare(
			'UPDATE document SET page_count = ?, scanned_count = ?, scanning_count = ?, updated_at = ? WHERE id = ?',
		)
			.bind(counts.pages, counts.scanned, counts.scanning, Date.now(), this.name)
			.run()
	}

	/** Empties the room when its document is deleted. */
	async destroy(): Promise<void> {
		await this.ctx.storage.deleteAlarm()
		await this.ctx.storage.deleteAll()
	}
}
