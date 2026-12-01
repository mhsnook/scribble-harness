import {
	type QueryClient,
	queryOptions,
	useMutation,
	useQueryClient,
} from '@tanstack/react-query'
import { useRef, useState } from 'react'

import type {
	DocumentDetail,
	DocumentEntry,
	DocumentPage,
	ScanEngine,
} from '../../shared/document'
import { failureText } from '../lib/failure'
import {
	chooseScan,
	createDocument,
	addPages,
	deleteDocument,
	deletePage,
	renameDocument,
	reorderPages,
	scanPage,
	fetchDocument,
	fetchDocuments,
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

/** Changes one page in a cached document. The document's counts are left as
 * they are, because the reader derives its own from `pages`. */
function updatePage(
	client: QueryClient,
	id: string,
	key: number,
	change: (page: DocumentPage) => DocumentPage,
): void {
	client.setQueryData<DocumentDetail>(documentQuery(id).queryKey, (held) =>
		held === undefined
			? held
			: {
					...held,
					pages: held.pages.map((one) => (one.page === key ? change(one) : one)),
				},
	)
}

const keepPage = (client: QueryClient, id: string, page: DocumentPage) =>
	updatePage(client, id, page.page, () => page)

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
			void client.invalidateQueries({ queryKey: documentsKey, exact: true })

			setProgress({ phase: 'uploading', name, done: 0, total })
			let stored = 0
			try {
				await Promise.all([
					plan.kind === 'pdf' ? uploadSource(document.id, plan.file) : null,
					storePages(
						document.id,
						Array.from({ length: total }, (_, at) => at + 1),
						(at) => (pdf === null ? renderImage(images[at]) : renderPage(pdf, at + 1)),
						(done) => {
							stored = done
							setProgress({ phase: 'uploading', name, done, total })
						},
					),
				])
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
	/** Adds images, already in page order, right after the page with key
	 * `afterPage`, or first when it is null. */
	add: (images: readonly File[], afterPage: number | null) => Promise<void>
}

/** Adds images to an open document, as new pages at a place in its order. */
export function useAddPages(id: string): PageAdding {
	const client = useQueryClient()
	const [progress, setProgress] = useState<PageAdding['progress']>(null)
	const [error, setError] = useState<unknown>(null)
	const detail = documentQuery(id).queryKey

	const add = async (images: readonly File[], afterPage: number | null) => {
		setError(null)
		const total = images.length
		setProgress({ done: 0, total })
		try {
			const keys = await addPages(id, { afterPage, count: total })
			void client.invalidateQueries({ queryKey: detail })
			await storePages(
				id,
				keys,
				(at) => renderImage(images[at]),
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
		onSuccess: (_, { key }) =>
			updatePage(client, id, key, (page) => ({ ...page, hasImage: true })),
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

/** Renaming any document, from the list or from its own screen. */
export function useRenameDocument() {
	const client = useQueryClient()

	const renamed = useMutation({
		mutationFn: ({ id, title }: { id: string; title: string }) =>
			renameDocument(id, title),
		onSuccess: (document) => {
			client.setQueryData<DocumentDetail>(documentQuery(document.id).queryKey, (held) =>
				held === undefined ? held : { ...held, document },
			)
			client.setQueryData<DocumentEntry[]>(documentsKey, (held) =>
				held?.map((one) => (one.id === document.id ? document : one)),
			)
		},
	})

	return {
		rename: (id: string, title: string) => renamed.mutate({ id, title }),
		failure: failureText("That name didn't save.", renamed.error),
	}
}

/** Takes a page out of the cached order first, so it leaves the list at once,
 * and reads the document back when the server refuses. */
export function useDeletePage(id: string) {
	const client = useQueryClient()
	const detail = documentQuery(id).queryKey

	const removed = useMutation({
		mutationFn: (key: number) => deletePage(id, key),
		onMutate: async (key) => {
			await client.cancelQueries({ queryKey: detail })
			client.setQueryData<DocumentDetail>(detail, (held) =>
				held === undefined
					? held
					: { ...held, pages: held.pages.filter((page) => page.page !== key) },
			)
		},
		onError: () => client.invalidateQueries({ queryKey: detail }),
		onSettled: () => client.invalidateQueries({ queryKey: documentsKey, exact: true }),
	})

	return {
		remove: (key: number) => removed.mutate(key),
		failure: failureText("That page didn't delete.", removed.error),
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
