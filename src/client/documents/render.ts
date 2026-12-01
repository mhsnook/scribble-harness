import type { PDFDocumentProxy } from 'pdfjs-dist'

/**
 * Turns a PDF into one JPEG per page in the browser, because a Worker has no
 * canvas to draw a page on. pdf.js loads on first use, so the library screen
 * does not carry it until a writer adds a document.
 */

/** The long side of a page image. Small print stays legible to the models at
 * this size, and a page stays under a megabyte. */
const longSide = 2000

export async function openPdf(file: Blob): Promise<PDFDocumentProxy> {
	const [pdfjs, worker] = await Promise.all([
		import('pdfjs-dist'),
		import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
	])
	pdfjs.GlobalWorkerOptions.workerSrc = worker.default

	return pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise
}

export async function renderPage(pdf: PDFDocumentProxy, page: number): Promise<Blob> {
	const proxy = await pdf.getPage(page)
	const natural = proxy.getViewport({ scale: 1 })
	const viewport = proxy.getViewport({
		scale: longSide / Math.max(natural.width, natural.height),
	})

	const canvas = document.createElement('canvas')
	canvas.width = Math.round(viewport.width)
	canvas.height = Math.round(viewport.height)

	try {
		await proxy.render({ canvas, viewport }).promise
		return await new Promise<Blob>((resolve, reject) => {
			canvas.toBlob(
				(blob) =>
					blob === null ? reject(new Error('The page did not draw.')) : resolve(blob),
				'image/jpeg',
				0.85,
			)
		})
	} finally {
		proxy.cleanup()
		// Shrinks the canvas, because browsers hold a drawn canvas's pixels until
		// it is collected, and a 100-page upload would hold 100 of them.
		canvas.width = 0
		canvas.height = 0
	}
}
