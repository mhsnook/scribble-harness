import { describe, expect, it } from 'vitest'

import { readablePages } from '../../src/client/documents/PageState'
import type { DocumentPage, DocumentScan } from '../../src/shared/document'

const scan: DocumentScan = {
	id: 's1',
	engine: 'gemma',
	text: 'Harbour log',
	inputTokens: 10,
	outputTokens: 5,
	reasoningTokens: null,
	finishReason: 'stop',
	createdAt: 0,
}

const page = (key: number, scanned: boolean, hasImage = true): DocumentPage => ({
	page: key,
	hasImage,
	chosenScanId: scanned ? scan.id : null,
	label: null,
	scans: scanned ? [scan] : [],
})

const idle = {
	queued: new Set<number>(),
	running: new Set<number>(),
	failures: new Map(),
}

describe('the pages the read screen shows', () => {
	it('leaves out pages with no text, and keeps every page at its place', () => {
		const shown = readablePages(
			[page(1, false), page(2, true), page(3, false, false)],
			idle,
		)

		expect(shown.map(({ place, state }) => ({ place, state }))).toEqual([
			{ place: 2, state: 'scanned' },
		])
	})

	it('shows a page with no text while it waits or scans', () => {
		const shown = readablePages([page(7, false), page(8, false), page(9, false)], {
			...idle,
			queued: new Set([7]),
			running: new Set([9]),
		})

		expect(shown.map(({ place, state }) => ({ place, state }))).toEqual([
			{ place: 1, state: 'waiting' },
			{ place: 3, state: 'scanning' },
		])
	})

	it('keeps the text of a page whose scan again failed', () => {
		const shown = readablePages([page(1, true), page(2, false)], {
			...idle,
			failures: new Map([
				[1, 'The scan failed.'],
				[2, 'The scan failed.'],
			]),
		})

		expect(shown.map(({ place }) => place)).toEqual([1])
	})
})
