import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import type { DocumentEntry, PageEdit, ScanEngine } from '../../shared/document'
import { failureText } from '../lib/failure'
import {
	addPages,
	createDocument,
	deleteDocument,
	deletePage,
	editPage,
	fetchDocument,
	fetchDocuments,
	movePage,
	renameDocument,
	requestScans,
	stopScans,
	uploadPageImage,
	uploadSource,
} from './api'
import { planUpload } from './pages'
import { openPdf, renderImage, renderPage } from './render'

/** The document library's index through TanStack Query, and the calls that
 * change a document's room — `docs/documents.md`. Pages, scans and scan jobs
 * are read from the room's sync in `sync.ts`, so these calls do not touch a
 * cache of them. */

export const documentsKey = ['documents'] as const

export const documentsQuery = queryOptions({
	queryKey: documentsKey,
	queryFn: fetchDocuments,
})

/** One document's index row: its name and counts. */
export const documentEntryQuery = (id: string) =>
	queryOptions({
		queryKey: [...documentsKey, id] as const,
		queryFn: () => fetchDocument(id),
	})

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
	const [progress, setProgress] = useState<PageAdding['progress']>(null)
	const [error, setError] = useState<unknown>(null)

	const add = async (images: readonly File[], afterPage: number | null) => {
		setError(null)
		const total = images.length
		setProgress({ done: 0, total })
		try {
			const keys = await addPages(id, { afterPage, count: total })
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
		}
	}

	return { progress, failure: failureText("Those pages didn't add.", error), add }
}

/**
 * Moves a page. The order shows the move at once, from `pending`, and the
 * room's sync takes over when it lands, so a drop does not snap back while
 * the request is out.
 */
export function useMovePage(id: string) {
	const moved = useMutation({
		mutationFn: ({
			key,
			afterPage,
		}: {
			key: number
			afterPage: number | null
			order: number[]
		}) => movePage(id, key, afterPage),
	})

	return {
		move: (key: number, afterPage: number | null, order: number[]) =>
			moved.mutate({ key, afterPage, order }),
		/** Every key in the order the writer just dropped, while the move is out. */
		pending: moved.isPending ? moved.variables.order : null,
		failure: failureText("That move didn't save.", moved.error),
	}
}

/** Stores the image for a page that has none, which is how a writer fills a
 * page an interrupted upload left blank. */
export function useFillPage(id: string) {
	const filled = useMutation({
		mutationFn: async ({ key, image }: { key: number; image: File }) =>
			uploadPageImage(id, key, await renderImage(image)),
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
			client.removeQueries({ queryKey: documentEntryQuery(id).queryKey })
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
			client.setQueryData(documentEntryQuery(document.id).queryKey, document)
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

export function useDeletePage(id: string) {
	const removed = useMutation({ mutationFn: (key: number) => deletePage(id, key) })

	return {
		remove: (key: number) => removed.mutate(key),
		failure: failureText("That page didn't delete.", removed.error),
	}
}

/** Changes the scan a page shows, or its name. */
export function useEditPage(id: string) {
	const edited = useMutation({
		mutationFn: ({ key, edit }: { key: number; edit: PageEdit }) =>
			editPage(id, key, edit),
	})

	return {
		choose: (key: number, scanId: string) =>
			edited.mutate({ key, edit: { chosenScanId: scanId } }),
		name: (key: number, label: string) => edited.mutate({ key, edit: { label } }),
		failure: failureText("That change didn't save.", edited.error),
	}
}

/** Asking the room to scan pages, or to stop. The room runs the scans and its
 * sync shows them, so nothing here tracks them. */
export function useScanRequests(id: string) {
	const requested = useMutation({
		mutationFn: ({ keys, engine }: { keys: readonly number[]; engine: ScanEngine }) =>
			requestScans(id, keys, engine),
	})
	const stopped = useMutation({ mutationFn: () => stopScans(id) })

	return {
		add: (keys: readonly number[], engine: ScanEngine) =>
			requested.mutate({ keys, engine }),
		stop: () => stopped.mutate(),
		failure: failureText("Those scans didn't start.", requested.error ?? stopped.error),
	}
}
