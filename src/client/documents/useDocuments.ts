import {
	type QueryClient,
	queryOptions,
	useMutation,
	useQueryClient,
} from '@tanstack/react-query'
import { useRef, useState } from 'react'

import type { DocumentDetail, DocumentPage, ScanEngine } from '../../shared/document'
import { failureText } from '../lib/failure'
import {
	chooseScan,
	createDocument,
	addPages,
	deleteDocument,
	renameDocument,
	reorderPages,
	fetchDocument,
	fetchDocuments,
	scanPage,
	uploadPageImage,
	uploadSource,
} from './api'
import { planUpload } from './pages'
import { openPdf, renderImage, renderPage } from './render'

/** The document library through TanStack Query — `docs/documents.md`. */

export const documentsKey = ['documents'] as const

export const documentsQuery = queryOptions({
	queryKey: documentsKey,
	queryFn: fetchDocuments,
})

export const documentQuery = (id: string) =>
	queryOptions({
		queryKey: [...documentsKey, id] as const,
		queryFn: () => fetchDocument(id),
	})

/** Splices one page into a cached document. */
function keepPage(client: QueryClient, id: string, page: DocumentPage): void {
	client.setQueryData<DocumentDetail>(documentQuery(id).queryKey, (held) =>
		held === undefined
			? held
			: {
					document: {
						...held.document,
						scannedCount: held.pages.filter((one) =>
							one.page === page.page ? page.scans.length > 0 : one.scans.length > 0,
						).length,
					},
					pages: held.pages.map((one) => (one.page === page.page ? page : one)),
				},
	)
}

export type UploadProgress =
	| { phase: 'idle' }
	| { phase: 'reading'; name: string }
	| { phase: 'uploading'; name: string; done: number; total: number }

export type Upload = {
	progress: UploadProgress
	failure: string | null
	start: (files: readonly File[]) => Promise<string | null>
}

/** Concurrent page uploads. Rendering is the slow half and runs on the main
 * thread, so more than a few in flight only queues requests. */
const uploadLanes = 3

/** Draws and stores one image per page key, a few at a time. `draw` takes the
 * index into `keys`. */
async function storePages(
	id: string,
	keys: readonly number[],
	draw: (at: number) => Promise<Blob>,
	onStored: (done: number) => void,
): Promise<void> {
	let next = 0
	let done = 0
	const lane = async () => {
		while (next < keys.length) {
			const at = next++
			await uploadPageImage(id, keys[at], await draw(at))
			onStored(++done)
		}
	}
	await Promise.all(Array.from({ length: uploadLanes }, lane))
}

/** Adds a document from one PDF or a stack of images: opens the row, stores the
 * PDF if there is one, then draws and stores each page image. Answers the new
 * id, or null when it failed. */
export function useUpload(): Upload {
	const client = useQueryClient()
	const [progress, setProgress] = useState<UploadProgress>({ phase: 'idle' })
	const [error, setError] = useState<unknown>(null)

	const start = async (files: readonly File[]): Promise<string | null> => {
		setError(null)
		const plan = planUpload(files)
		if (plan.kind === 'refused') {
			setError(new Error(plan.reason))
			return null
		}
		const name = plan.title
		setProgress({ phase: 'reading', name })

		try {
			const pdf = plan.kind === 'pdf' ? await openPdf(plan.file) : null
			const images = plan.kind === 'images' ? plan.files : []
			const total = pdf === null ? images.length : pdf.numPages

			const document = await createDocument({ title: name, pageCount: total })
			await client.invalidateQueries({ queryKey: documentsKey, exact: true })
			if (plan.kind === 'pdf') await uploadSource(document.id, plan.file)

			setProgress({ phase: 'uploading', name, done: 0, total })
			let stored = 0
			try {
				await storePages(
					document.id,
					Array.from({ length: total }, (_, at) => at + 1),
					(at) => (pdf === null ? renderImage(images[at]) : renderPage(pdf, at + 1)),
					(done) => {
						stored = done
						setProgress({ phase: 'uploading', name, done, total })
					},
				)
			} catch (thrown) {
				// Deletes a document that got no page at all, which is what an image
				// the browser cannot decode leaves behind. One with some pages stays,
				// and the reader can fill its blanks one by one.
				if (stored === 0) await deleteDocument(document.id).catch(() => undefined)
				await client.invalidateQueries({ queryKey: documentsKey, exact: true })
				throw thrown
			} finally {
				await pdf?.loadingTask.destroy()
			}

			await client.invalidateQueries({ queryKey: documentsKey })
			setProgress({ phase: 'idle' })
			return document.id
		} catch (thrown) {
			setError(thrown)
			setProgress({ phase: 'idle' })
			return null
		}
	}

	return {
		progress,
		failure: failureText("That document didn't upload.", error),
		start,
	}
}

export type PageAdding = {
	/** Pages stored so far, out of `total`, while images are being added. */
	progress: { done: number; total: number } | null
	failure: string | null
	/** `after` counts the pages the new ones go after: 0 is the beginning. */
	add: (images: readonly File[], after: number) => Promise<void>
}

/** Adds images to an open document, as new pages at a place in its order. */
export function useAddPages(id: string): PageAdding {
	const client = useQueryClient()
	const [progress, setProgress] = useState<PageAdding['progress']>(null)
	const [error, setError] = useState<unknown>(null)
	const detail = documentQuery(id).queryKey

	const add = async (images: readonly File[], after: number) => {
		setError(null)
		const plan = planUpload(images)
		if (plan.kind !== 'images') {
			setError(
				new Error(
					plan.kind === 'refused'
						? plan.reason
						: 'Only images can be added to a document.',
				),
			)
			return
		}

		const total = plan.files.length
		setProgress({ done: 0, total })
		try {
			const keys = await addPages(id, { after, count: total })
			await client.invalidateQueries({ queryKey: detail })
			await storePages(
				id,
				keys,
				(at) => renderImage(plan.files[at]),
				(done) => setProgress({ done, total }),
			)
		} catch (thrown) {
			setError(thrown)
		} finally {
			setProgress(null)
			await client.invalidateQueries({ queryKey: documentsKey })
		}
	}

	return { progress, failure: failureText("Those pages didn't add.", error), add }
}

/** Moves pages in the cached order first, so a drag lands at once, and reads
 * the document back when the server refuses. */
export function useReorderPages(id: string) {
	const client = useQueryClient()
	const detail = documentQuery(id).queryKey

	const reordered = useMutation({
		mutationFn: (keys: readonly number[]) => reorderPages(id, keys),
		onMutate: async (keys) => {
			// Cancels a read already in flight, because it would land after this
			// write and put the old order back.
			await client.cancelQueries({ queryKey: detail })
			client.setQueryData<DocumentDetail>(detail, (held) => {
				if (held === undefined) return held
				const byKey = new Map(held.pages.map((page) => [page.page, page]))
				return { ...held, pages: keys.flatMap((key) => byKey.get(key) ?? []) }
			})
		},
		onError: () => client.invalidateQueries({ queryKey: detail }),
	})

	return {
		reorder: (keys: readonly number[]) => reordered.mutate(keys),
		failure: failureText("That order didn't save.", reordered.error),
	}
}

/** Stores the image for a page that has none, which is how a writer fills a
 * page an interrupted upload left blank. */
export function useFillPage(id: string) {
	const client = useQueryClient()

	const filled = useMutation({
		mutationFn: async ({ key, image }: { key: number; image: File }) =>
			uploadPageImage(id, key, await renderImage(image)),
		onSuccess: () => client.invalidateQueries({ queryKey: documentQuery(id).queryKey }),
	})

	return {
		fill: (key: number, image: File) => filled.mutate({ key, image }),
		filling: filled.isPending ? filled.variables.key : null,
		failure: failureText("That image didn't store.", filled.error),
	}
}

export function useDeleteDocument() {
	const client = useQueryClient()

	return useMutation({
		mutationFn: deleteDocument,
		onSuccess: (_, id) => {
			client.removeQueries({ queryKey: documentQuery(id).queryKey })
			return client.invalidateQueries({ queryKey: documentsKey, exact: true })
		},
	})
}

export function useRenameDocument(id: string) {
	const client = useQueryClient()

	const renamed = useMutation({
		mutationFn: (title: string) => renameDocument(id, title),
		onSuccess: (document) => {
			client.setQueryData<DocumentDetail>(documentQuery(id).queryKey, (held) =>
				held === undefined ? held : { ...held, document },
			)
			return client.invalidateQueries({ queryKey: documentsKey, exact: true })
		},
	})

	return {
		rename: (title: string) => renamed.mutate(title),
		failure: failureText("That name didn't save.", renamed.error),
	}
}

export function useChooseScan(id: string) {
	const client = useQueryClient()

	const chosen = useMutation({
		mutationFn: ({ page, scanId }: { page: number; scanId: string }) =>
			chooseScan(id, page, scanId),
		onSuccess: (page) => keepPage(client, id, page),
	})

	return {
		choose: (page: number, scanId: string) => chosen.mutate({ page, scanId }),
		failure: failureText("That choice didn't save.", chosen.error),
	}
}

export type ScanQueue = {
	/** Pages waiting or being read, in the order they will run. */
	queued: readonly number[]
	running: ReadonlySet<number>
	/** Why a page's last scan failed, by page. */
	failures: ReadonlyMap<number, string>
	add: (pages: readonly number[], engine: ScanEngine) => void
	stop: () => void
}

/** Scans in flight at once. Each is one model call of a few seconds. */
const scanLanes = 2

/**
 * Scans pages one request each, from this tab. Closing the tab stops the batch
 * after the scans in flight, and every finished page is already stored.
 */
export function useScanQueue(id: string): ScanQueue {
	const client = useQueryClient()
	const waiting = useRef<{ page: number; engine: ScanEngine }[]>([])
	const lanes = useRef(0)
	const [queued, setQueued] = useState<readonly number[]>([])
	const [running, setRunning] = useState<ReadonlySet<number>>(new Set())
	const [failures, setFailures] = useState<ReadonlyMap<number, string>>(new Map())

	const publish = () => setQueued(waiting.current.map((job) => job.page))

	const lane = async () => {
		lanes.current += 1
		try {
			for (let job = waiting.current.shift(); job; job = waiting.current.shift()) {
				const { page, engine } = job
				publish()
				setRunning((held) => new Set(held).add(page))
				try {
					keepPage(client, id, await scanPage(id, page, engine))
					setFailures((held) => {
						const next = new Map(held)
						next.delete(page)
						return next
					})
				} catch (thrown) {
					const reason = failureText("That page didn't scan.", thrown) ?? ''
					setFailures((held) => new Map(held).set(page, reason))
				} finally {
					setRunning((held) => {
						const next = new Set(held)
						next.delete(page)
						return next
					})
				}
			}
		} finally {
			lanes.current -= 1
			if (lanes.current === 0) {
				void client.invalidateQueries({ queryKey: documentsKey, exact: true })
			}
		}
	}

	return {
		queued,
		running,
		failures,
		add: (pages, engine) => {
			const held = new Set(waiting.current.map((job) => job.page))
			for (const page of pages) {
				if (!held.has(page)) waiting.current.push({ page, engine })
			}
			publish()
			while (lanes.current < scanLanes && waiting.current.length > 0) void lane()
		},
		stop: () => {
			waiting.current = []
			publish()
		},
	}
}
