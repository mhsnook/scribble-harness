import { shortDate } from '../lib/when'

/**
 * Decides what a set of picked files becomes: one PDF, or a stack of images
 * taken as pages in filename order. Kept apart from the drawing in `render.ts`
 * so it runs without a browser.
 */

/** The image formats `renderImage` can draw, by extension, with the MIME type a
 * browser gives each one. */
const imageFormats = {
	jpg: 'image/jpeg',
	jpeg: 'image/jpeg',
	gif: 'image/gif',
	png: 'image/png',
	webp: 'image/webp',
	avif: 'image/avif',
	bmp: 'image/bmp',
	heic: 'image/heic',
	heif: 'image/heif',
} as const

const imageTypes = new Set<string>(Object.values(imageFormats))

/** For a file input's `accept`. Extensions rather than `application/pdf,image/*`,
 * because some file dialogs turn a list of types into a filter menu that opens
 * on the first type and hides the rest. */
export const imageExtensions = Object.keys(imageFormats)
	.map((ext) => `.${ext}`)
	.join(',')
export const pdfOrImageExtensions = `.pdf,${imageExtensions}`

export type PickedFile = { name: string; type: string }

export type UploadPlan<F extends PickedFile> =
	| { kind: 'pdf'; file: F; title: string }
	| { kind: 'images'; files: F[]; title: string }
	| { kind: 'refused'; reason: string }

const extension = (name: string) => /\.([^.]+)$/.exec(name)?.[1].toLowerCase() ?? ''

// Each check reads the extension as well as `type`, because some apps and drag
// sources hand over a file whose `type` is empty.
const isPdf = (file: PickedFile) =>
	file.type === 'application/pdf' || extension(file.name) === 'pdf'

const isImage = (file: PickedFile) =>
	imageTypes.has(file.type) || Object.hasOwn(imageFormats, extension(file.name))

/** HEIC and HEIF need a decoder of their own, because Chrome and Firefox
 * cannot draw them. */
export const isHeic = (file: PickedFile) =>
	/^image\/hei[cf]/.test(file.type) || /^hei[cf]$/.test(extension(file.name))

/** Numeric-aware, so "page 2" sorts before "page 10" and screenshot names that
 * carry a timestamp sort in the order they were taken. */
const byName = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })

export function planUpload<F extends PickedFile>(
	files: readonly F[],
	now: number = Date.now(),
): UploadPlan<F> {
	if (files.length === 0) return { kind: 'refused', reason: 'No files were picked.' }

	const pdfs = files.filter(isPdf)
	if (pdfs.length > 0) {
		return pdfs.length === 1 && files.length === 1
			? { kind: 'pdf', file: pdfs[0], title: stem(pdfs[0].name) || 'Untitled document' }
			: { kind: 'refused', reason: 'Add one PDF on its own, or any number of images.' }
	}

	if (!files.every(isImage)) {
		return {
			kind: 'refused',
			reason: `Only PDFs and images can be added (pdf, ${Object.keys(imageFormats).join(', ')}).`,
		}
	}

	const ordered = files.toSorted((a, b) => byName.compare(a.name, b.name))

	return {
		kind: 'images',
		files: ordered,
		title: imagesTitle(
			ordered.map((f) => f.name),
			now,
		),
	}
}

function stem(name: string): string {
	return name.replace(/\.[^.]+$/, '').trim()
}

/** The name the images share, without the numbering that tells them apart, or
 * a count and the day they were added when they share too little to name. */
export function imagesTitle(names: readonly string[], now: number = Date.now()): string {
	const stems = names.map(stem)
	if (stems.length === 1) return stems[0] || `1 image, ${shortDate(now)}`

	let shared = stems[0]
	for (const one of stems.slice(1)) {
		let at = 0
		while (at < shared.length && at < one.length && shared[at] === one[at]) at++
		shared = shared.slice(0, at)
	}
	shared = shared.replace(/[\s\d._\-–—,:()[\]]+$/, '').trim()

	return shared.length >= 3 ? shared : `${names.length} images, ${shortDate(now)}`
}

/** How the page list and the reading view name a page: "3. diagrams" for a
 * named page, "p. 3" otherwise. */
export function pageMarker(place: number, label: string | null): string {
	return label === null ? `p. ${place}` : `${place}. ${label}`
}

/** The title bar's count, from the room's pages rather than the index row,
 * which lags behind a scan that has just landed. */
export function scannedSubtitle(pages: readonly { scans: readonly unknown[] }[]): string {
	const scanned = pages.filter((page) => page.scans.length > 0).length
	return `${scanned} of ${pages.length} pages scanned`
}
