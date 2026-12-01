import { describe, expect, it, vi } from 'vitest'

import type { DocumentPage } from '../../src/shared/document'

/** The tab-wide scan queue, with the scan route stubbed. It holds no React
 * state, so a batch here runs the way it does after its screen unmounts. */

const pending = new Map<number, (page: DocumentPage) => void>()

vi.mock('../../src/client/documents/api', () => ({
	scanPage: (_id: string, key: number) =>
		new Promise<DocumentPage>((resolve) => pending.set(key, resolve)),
}))

const { addScans, stopScans } = await import('../../src/client/documents/scanQueue')

function scanned(key: number): DocumentPage {
	return { page: key, hasImage: true, chosenScanId: 's', scans: [] }
}

function hooks() {
	return { onPage: vi.fn<(page: DocumentPage) => void>(), onDone: vi.fn<() => void>() }
}

describe('the scan queue', () => {
	it('runs two pages at a time and keeps the rest waiting', () => {
		const onPage = vi.fn<(page: DocumentPage) => void>()
		addScans('doc-a', [1, 2, 3, 4], 'gemma', { ...hooks(), onPage })

		expect([...pending.keys()]).toEqual([1, 2])
	})

	it('skips a page that is already waiting or running', () => {
		pending.clear()
		addScans('doc-b', [1, 2, 3], 'gemma', hooks())
		addScans('doc-b', [2, 3, 4], 'gemma', hooks())

		expect([...pending.keys()]).toEqual([1, 2])
	})

	it('hands each page back and says when the batch is done', async () => {
		pending.clear()
		const onPage = vi.fn<(page: DocumentPage) => void>()
		const onDone = vi.fn<() => void>()
		addScans('doc-c', [1], 'gemma', { onPage, onDone })

		pending.get(1)?.(scanned(1))
		await vi.waitFor(() => expect(onDone).toHaveBeenCalledOnce())

		expect(onPage).toHaveBeenCalledWith(scanned(1))
	})

	it('stops the waiting pages and lets the running ones finish', async () => {
		pending.clear()
		const onDone = vi.fn<() => void>()
		addScans('doc-d', [1, 2, 3], 'gemma', { ...hooks(), onDone })
		stopScans('doc-d')

		pending.get(1)?.(scanned(1))
		pending.get(2)?.(scanned(2))
		await vi.waitFor(() => expect(onDone).toHaveBeenCalledOnce())

		expect(pending.has(3)).toBe(false)
	})
})
