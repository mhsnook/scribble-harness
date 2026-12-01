import type { PDFDocumentProxy } from 'pdfjs-dist'

import { isHeic } from './pages'

/**
 * Turns a PDF, or a stack of images, into one JPEG per page in the browser,
 * because a Worker has no canvas to draw a page on. pdf.js loads on first use,
 * so the library screen does not carry it until a writer adds a PDF.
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
		return await toJpeg(canvas)
	} finally {
		proxy.cleanup()
		// Shrinks the canvas, because browsers hold a drawn canvas's pixels until
		// it is collected, and a 100-page upload would hold 100 of them.
		canvas.width = 0
		canvas.height = 0
	}
}

/**
 * Redraws an image as a page JPEG, so every page reaches a model in one format
 * and under the size cap whatever the writer picked — a 5K PNG screenshot, a
 * WebP, an iPhone HEIC. Only shrinks, because enlarging a small image adds no
 * legible detail.
 */
export async function renderImage(file: File): Promise<Blob> {
	const bitmap = isHeic(file) ? await decodeHeic(file) : await createImageBitmap(file)
	const scale = Math.min(1, longSide / Math.max(bitmap.width, bitmap.height))

	const canvas = document.createElement('canvas')
	canvas.width = Math.round(bitmap.width * scale)
	canvas.height = Math.round(bitmap.height * scale)

	try {
		const context = canvas.getContext('2d')
		if (context === null) throw new Error('The browser gave no canvas to draw on.')
		// Fills white first, because transparent screenshot areas turn black in a JPEG.
		context.fillStyle = '#fff'
		context.fillRect(0, 0, canvas.width, canvas.height)
		context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)

		return await toJpeg(canvas)
	} finally {
		bitmap.close()
		canvas.width = 0
		canvas.height = 0
	}
}

/** heic-to loads on first use, because it carries libheif and weighs ≈3 MB. */
async function decodeHeic(file: Blob): Promise<ImageBitmap> {
	const { heicTo } = await import('heic-to')
	return heicTo({ blob: file, type: 'bitmap' })
}

function toJpeg(canvas: HTMLCanvasElement): Promise<Blob> {
	return new Promise<Blob>((resolve, reject) => {
		canvas.toBlob(
			(blob) =>
				blob === null ? reject(new Error('The page did not draw.')) : resolve(blob),
			'image/jpeg',
			0.85,
		)
	})
}
