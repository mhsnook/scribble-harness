import type { DocumentPage } from '../../shared/document'
import { cx } from '../lib/cx'
import type { ScanState } from './sync'

/** How a page's dot reads, one entry per state. */
const pageStates = {
	failed: { label: 'failed', dot: 'bg-accent-edge' },
	scanning: { label: 'scanning', dot: 'animate-pulse bg-faint' },
	waiting: { label: 'waiting', dot: 'animate-pulse bg-faint' },
	scanned: { label: 'scanned', dot: 'bg-green' },
	unscanned: { label: 'not scanned', dot: 'border border-edge' },
	missing: { label: 'no image', dot: 'border border-dashed border-faint' },
} as const

export type PageStateName = keyof typeof pageStates

export function pageState(page: DocumentPage, marks: ScanState): PageStateName {
	if (marks.failures.has(page.page)) return 'failed'
	if (marks.running.has(page.page)) return 'scanning'
	if (marks.queued.has(page.page)) return 'waiting'
	if (page.scans.length > 0) return 'scanned'
	return page.hasImage ? 'unscanned' : 'missing'
}

/** A page the room is about to scan or is scanning now. The read screen shows
 * a dot for these states and no other. */
export const inFlight = (state: PageStateName) =>
	state === 'waiting' || state === 'scanning'

/** The pages the read screen shows, each with its place: a page with text, and
 * a page waiting or scanning, so the writer sees it coming. */
export function readablePages(
	pages: readonly DocumentPage[],
	marks: ScanState,
): { page: DocumentPage; place: number; state: PageStateName }[] {
	return pages.flatMap((page, index) => {
		const state = pageState(page, marks)
		return page.scans.length > 0 || inFlight(state)
			? [{ page, place: index + 1, state }]
			: []
	})
}

/** A page's state as a dot, in the page list and beside a reading-view marker. */
export function PageState({ state }: { state: PageStateName }) {
	const { label, dot } = pageStates[state]

	return (
		<span aria-label={label} className={cx('size-2 rounded-full', dot)} title={label} />
	)
}
