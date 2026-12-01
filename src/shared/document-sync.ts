import { definePartyCollection } from 'party-db'
import { z } from 'zod'

import { type DocumentPage, type DocumentScan, scanEngineSchema } from './document'

/**
 * The `page`, `scan` and `scan_job` party-db collections a Document Room serves
 * — `docs/documents.md`, `docs/sync.md`. The schemas spell the columns as the
 * tables do, and `toPages` maps them to the shapes the reader uses.
 */

/** One page. `page` is its key, which its image and scans are stored under;
 * `position` is its place in reading order. `has_image` is SQLite's 0 or 1. */
export const pageRowSchema = z.object({
	seq: z.number().optional(),
	page: z.number().int(),
	position: z.number().int(),
	has_image: z.number().int(),
	chosen_scan_id: z.string().nullable(),
	/** The writer's name for the page, such as "diagrams". */
	label: z.string().nullable(),
})
export type PageRow = z.infer<typeof pageRowSchema>

export const scanRowSchema = z.object({
	seq: z.number().optional(),
	id: z.string(),
	page: z.number().int(),
	engine: scanEngineSchema,
	text: z.string(),
	input_tokens: z.number().int().nullable(),
	output_tokens: z.number().int().nullable(),
	reasoning_tokens: z.number().int().nullable(),
	finish_reason: z.string().nullable(),
	created_at: z.number(),
})
export type ScanRow = z.infer<typeof scanRowSchema>

/** A page waiting to be scanned, being scanned, or whose last scan failed. A
 * job that succeeds is deleted in the same commit that adds its scan. */
export const scanJobStates = ['queued', 'running', 'failed'] as const

export const scanJobRowSchema = z.object({
	seq: z.number().optional(),
	/** One job per page at a time, so the page key is the job's key. */
	page: z.number().int(),
	engine: scanEngineSchema,
	state: z.enum(scanJobStates),
	failure: z.string().nullable(),
	created_at: z.number(),
})
export type ScanJobRow = z.infer<typeof scanJobRowSchema>

export const pageCollection = definePartyCollection({
	name: 'page',
	key: 'page',
	schema: pageRowSchema,
})

export const scanCollection = definePartyCollection({
	name: 'scan',
	key: 'id',
	schema: scanRowSchema,
})

export const scanJobCollection = definePartyCollection({
	name: 'scan_job',
	key: 'page',
	schema: scanJobRowSchema,
})

export const documentCollections = [pageCollection, scanCollection, scanJobCollection]

export function toScan(row: ScanRow): DocumentScan {
	return {
		id: row.id,
		engine: row.engine,
		text: row.text,
		inputTokens: row.input_tokens,
		outputTokens: row.output_tokens,
		reasoningTokens: row.reasoning_tokens,
		finishReason: row.finish_reason,
		createdAt: row.created_at,
	}
}

/** Pages in reading order, each with its scans oldest first. */
export function toPages(
	pages: readonly PageRow[],
	scans: readonly ScanRow[],
): DocumentPage[] {
	const byPage = new Map<number, DocumentScan[]>()
	for (const row of [...scans].sort((a, b) => a.created_at - b.created_at)) {
		const held = byPage.get(row.page)
		if (held === undefined) byPage.set(row.page, [toScan(row)])
		else held.push(toScan(row))
	}

	return [...pages]
		.sort((a, b) => a.position - b.position)
		.map((row) => ({
			page: row.page,
			hasImage: row.has_image === 1,
			chosenScanId: row.chosen_scan_id,
			label: row.label,
			scans: byPage.get(row.page) ?? [],
		}))
}
