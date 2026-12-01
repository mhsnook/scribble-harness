import { z } from 'zod'

/**
 * The document library: PDFs the writer uploads, one image per page, and the
 * scans that read text off those images — `docs/documents.md`. Separate from
 * the article index, and nothing here names an Article.
 */

/** The models a page can be scanned with. The first is the default. */
export const scanEngineSchema = z.enum(['gemma', 'moondream', 'kimi'])
export type ScanEngine = z.infer<typeof scanEngineSchema>

export const DEFAULT_ENGINE: ScanEngine = 'gemma'

/** What the client shows for an engine. The model behind it is named in
 * `src/server/llm/vision.ts`, and only there. */
type EngineInfo = {
	label: string
	/** USD per million tokens, from the Workers AI pricing page. */
	inputPrice: number
	outputPrice: number
}

export const ENGINES: Record<ScanEngine, EngineInfo> = {
	gemma: {
		label: 'Gemma 4 26B',
		inputPrice: 0.1,
		outputPrice: 0.3,
	},
	moondream: {
		label: 'Moondream 3.1',
		inputPrice: 0.3,
		outputPrice: 1,
	},
	kimi: {
		label: 'Kimi K2.6',
		inputPrice: 0.95,
		outputPrice: 4,
	},
}

/** Token counts per page for an engine with no measured scans yet. Guesses: a
 * page image of about 2,000 tokens and a dense page of text out. */
const GUESSED_INPUT_TOKENS = 2000
const GUESSED_OUTPUT_TOKENS = 800

/** USD to scan 100 pages, from measured scans where there are any. */
export function costPer100Pages(
	engine: ScanEngine,
	measured: readonly Pick<DocumentScan, 'inputTokens' | 'outputTokens'>[] = [],
): { usd: number; measuredFrom: number } {
	const counted = measured.filter(
		(scan) => scan.inputTokens !== null && scan.outputTokens !== null,
	)
	const average = (pick: (scan: (typeof counted)[number]) => number) =>
		counted.reduce((sum, scan) => sum + pick(scan), 0) / counted.length

	const input =
		counted.length === 0 ? GUESSED_INPUT_TOKENS : average((s) => s.inputTokens ?? 0)
	const output =
		counted.length === 0 ? GUESSED_OUTPUT_TOKENS : average((s) => s.outputTokens ?? 0)
	return {
		usd: 100 * scanCost(engine, input, output),
		measuredFrom: counted.length,
	}
}

/** USD for one scan's token counts. */
export function scanCost(
	engine: ScanEngine,
	inputTokens: number,
	outputTokens: number,
): number {
	const { inputPrice, outputPrice } = ENGINES[engine]

	return (inputTokens * inputPrice + outputTokens * outputPrice) / 1_000_000
}

export const documentEntrySchema = z.strictObject({
	id: z.string().min(1),
	title: z.string(),
	pageCount: z.number().int().nonnegative(),
	/** Pages with at least one scan. */
	scannedCount: z.number().int().nonnegative(),
	/** Pages waiting or being scanned. */
	scanningCount: z.number().int().nonnegative(),
	createdAt: z.number().int(),
	updatedAt: z.number().int(),
})
export type DocumentEntry = z.infer<typeof documentEntrySchema>

const documentScanSchema = z.strictObject({
	id: z.string().min(1),
	engine: scanEngineSchema,
	text: z.string(),
	/** Null when the model did not report usage. */
	inputTokens: z.number().int().nullable(),
	outputTokens: z.number().int().nullable(),
	/** Of the output, the tokens the model spent reasoning. */
	reasoningTokens: z.number().int().nullable(),
	/** Why the model stopped: `stop` for a finished answer, `length` for one cut
	 * off at the token budget. Null when the model did not say. */
	finishReason: z.string().nullable(),
	createdAt: z.number().int(),
})
export type DocumentScan = z.infer<typeof documentScanSchema>

const documentPageSchema = z.strictObject({
	/** The page's key, which its image and scans are stored under. It is the
	 * upload order and never changes, so it is not the page's place: a document
	 * lists its pages in reading order, and the place is the index there. */
	page: z.number().int().positive(),
	hasImage: z.boolean(),
	/** The scan the reader shows. Null until the first scan lands, which the
	 * server then picks. */
	chosenScanId: z.string().nullable(),
	/** The writer's name for the page. Null when it has none. */
	label: z.string().nullable(),
	/** Oldest first. */
	scans: z.array(documentScanSchema),
})
export type DocumentPage = z.infer<typeof documentPageSchema>

export const documentListSchema = z.object({ documents: z.array(documentEntrySchema) })

export const documentReplySchema = z.object({ document: documentEntrySchema })

export const newDocumentSchema = z.strictObject({
	title: z.string().trim().min(1),
	pageCount: z.number().int().positive().max(2000),
})
export type NewDocument = z.infer<typeof newDocumentSchema>

export const documentEditSchema = z.strictObject({ title: z.string().trim().min(1) })
export type DocumentEdit = z.infer<typeof documentEditSchema>

/** Moves the page with key `page` to right after the page with key
 * `afterPage`, or first when it is null. */
export const pageMoveSchema = z.strictObject({
	page: z.number().int().positive(),
	afterPage: z.number().int().positive().nullable(),
})

/** New pages go right after the page with key `afterPage`, or first when it is
 * null. A key rather than a place, so a tab holding an old order still puts
 * them beside the page the writer pointed at. */
export const newPagesSchema = z.strictObject({
	afterPage: z.number().int().positive().nullable(),
	count: z.number().int().positive().max(500),
})
export type NewPages = z.infer<typeof newPagesSchema>

export const newPagesReplySchema = z.object({
	pages: z.array(z.number().int().positive()),
})

/** Pages to scan, by key. The room skips any already waiting or being read. */
export const scanRequestSchema = z.strictObject({
	pages: z.array(z.number().int().positive()).min(1).max(2000),
	engine: scanEngineSchema.default(DEFAULT_ENGINE),
})

/** A change to one page: the scan it shows, its name, or both. An empty name
 * clears it. */
export const pageEditSchema = z
	.strictObject({
		chosenScanId: z.string().min(1).optional(),
		label: z.string().trim().max(80).optional(),
	})
	.refine((edit) => edit.chosenScanId !== undefined || edit.label !== undefined, {
		error: 'A page edit changes the shown scan, the name, or both.',
	})
export type PageEdit = z.infer<typeof pageEditSchema>

/** The scan a page shows, which falls back to the newest when the chosen id is
 * missing, so a deleted scan cannot blank the page. */
export function shownScan(page: DocumentPage): DocumentScan | undefined {
	return page.scans.find((scan) => scan.id === page.chosenScanId) ?? page.scans.at(-1)
}
