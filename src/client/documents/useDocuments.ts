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
	deleteDocument,
	renameDocument,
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
			const draw = (page: number) =>
				pdf === null ? renderImage(images[page - 1]) : renderPage(pdf, page)

			const document = await createDocument({ title: name, pageCount: total })
			await client.invalidateQueries({ queryKey: documentsKey, exact: true })
			if (plan.kind === 'pdf') await uploadSource(document.id, plan.file)

			let next = 1
			let done = 0
			setProgress({ phase: 'uploading', name, done, total })
			const lane = async () => {
				while (next <= total) {
					const page = next++
					await uploadPageImage(document.id, page, await draw(page))
					done += 1
					setProgress({ phase: 'uploading', name, done, total })
				}
			}
			await Promise.all(Array.from({ length: uploadLanes }, lane))
			await pdf?.loadingTask.destroy()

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
