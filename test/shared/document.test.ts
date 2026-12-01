import { describe, expect, it } from 'vitest'

import { costPer100Pages, type DocumentPage, shownScan } from '../../src/shared/document'

function scan(
	id: string,
	inputTokens: number | null = null,
	outputTokens: number | null = null,
) {
	return {
		id,
		engine: 'moondream' as const,
		text: id,
		inputTokens,
		outputTokens,
		reasoningTokens: null,
		finishReason: null,
		createdAt: 1,
	}
}

describe('the cost of 100 pages', () => {
	it('falls back to the guessed token counts with no measured scans', () => {
		const { usd, measuredFrom } = costPer100Pages('moondream')

		expect(measuredFrom).toBe(0)
		expect(usd).toBeCloseTo(0.14)
	})

	it('averages the scans that reported usage, and skips the ones that did not', () => {
		const { usd, measuredFrom } = costPer100Pages('moondream', [
			scan('a', 1000, 500),
			scan('b', 3000, 1500),
			scan('c'),
		])

		expect(measuredFrom).toBe(2)
		// 100 pages × (2,000 in × $0.30 + 1,000 out × $1.00) per million.
		expect(usd).toBeCloseTo(0.16)
	})
})

describe('the scan a page shows', () => {
	const page = (chosenScanId: string | null): DocumentPage => ({
		page: 1,
		hasImage: true,
		chosenScanId,
		label: null,
		scans: [scan('old'), scan('new')],
	})

	it('is the chosen one', () => {
		expect(shownScan(page('old'))?.id).toBe('old')
	})

	it('falls back to the newest when the chosen one is gone', () => {
		expect(shownScan(page('deleted'))?.id).toBe('new')
	})
})
