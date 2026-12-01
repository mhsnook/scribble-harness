import { describe, expect, it } from 'vitest'

import {
	imagesTitle,
	isHeic,
	pageMarker,
	planUpload,
	scannedSubtitle,
} from '../../src/client/documents/pages'

const file = (name: string, type: string) => ({ name, type })
const png = (name: string) => file(name, 'image/png')

describe('what a set of picked files becomes', () => {
	it('takes one PDF as a PDF, named for its file', () => {
		const plan = planUpload([file('Harbour records.pdf', 'application/pdf')])

		expect(plan).toMatchObject({ kind: 'pdf', title: 'Harbour records' })
	})

	it('takes images as pages in filename order, counting numbers as numbers', () => {
		const plan = planUpload([png('page 10.png'), png('page 2.png'), png('page 1.png')])

		expect(plan.kind).toBe('images')
		expect(plan.kind === 'images' && plan.files.map((one) => one.name)).toEqual([
			'page 1.png',
			'page 2.png',
			'page 10.png',
		])
	})

	it('refuses a PDF mixed in with images', () => {
		const plan = planUpload([file('a.pdf', 'application/pdf'), png('b.png')])

		expect(plan.kind).toBe('refused')
	})

	it('refuses two PDFs', () => {
		const pdf = file('a.pdf', 'application/pdf')

		expect(planUpload([pdf, pdf]).kind).toBe('refused')
	})

	it('refuses a file that is neither, and lists the formats it takes', () => {
		expect(planUpload([file('notes.txt', 'text/plain')])).toEqual({
			kind: 'refused',
			reason:
				'Only PDFs and images can be added (pdf, jpg, jpeg, gif, png, webp, avif, bmp, heic, heif).',
		})
	})

	it('reads the extension when a file arrives with no type', () => {
		expect(planUpload([file('Harbour records.PDF', '')]).kind).toBe('pdf')
		expect(planUpload([file('shot.png', ''), file('photo.HEIC', '')]).kind).toBe('images')
	})

	it('takes HEIC and HEIF photos as images', () => {
		const plan = planUpload([
			file('IMG_0001.heic', 'image/heic'),
			file('IMG_0002.heif', 'image/heif'),
		])

		expect(plan.kind).toBe('images')
	})

	it('refuses an image format it cannot draw', () => {
		expect(planUpload([file('scan.tiff', 'image/tiff')]).kind).toBe('refused')
	})
})

describe('telling a HEIC photo apart', () => {
	it('knows one by its type or its extension', () => {
		expect(isHeic(file('a.heic', 'image/heic'))).toBe(true)
		expect(isHeic(file('a.HEIF', ''))).toBe(true)
		expect(isHeic(file('photo', 'image/heic-sequence'))).toBe(true)
		expect(isHeic(file('a.png', 'image/png'))).toBe(false)
	})
})

describe('naming a stack of images', () => {
	it('uses the name they share, without the numbering', () => {
		expect(imagesTitle(['Harbour records p1.png', 'Harbour records p2.png'])).toBe(
			'Harbour records p',
		)
		expect(imagesTitle(['scan-001.jpg', 'scan-002.jpg', 'scan-010.jpg'])).toBe('scan')
	})

	it('trims a screenshot timestamp back to its date', () => {
		expect(
			imagesTitle([
				'Screenshot 2026-12-01 at 10.02.03.png',
				'Screenshot 2026-12-01 at 10.04.51.png',
			]),
		).toBe('Screenshot 2026-12-01 at')
	})

	it('counts them, with the day they were added, when they share too little to name', () => {
		const now = new Date(2026, 11, 1).getTime()

		expect(imagesTitle(['a.png', 'b.png', 'c.png'], now)).toBe('3 images, 1 dec')
	})
})

describe('the page marker', () => {
	it('names a named page by its place and name', () => {
		expect(pageMarker(3, 'diagrams')).toBe('3. diagrams')
	})

	it('numbers a page with no name', () => {
		expect(pageMarker(3, null)).toBe('p. 3')
	})
})

describe('the scanned count', () => {
	it('counts the pages with at least one scan', () => {
		expect(scannedSubtitle([{ scans: [1, 2] }, { scans: [] }, { scans: [1] }])).toBe(
			'2 of 3 pages scanned',
		)
	})
})
