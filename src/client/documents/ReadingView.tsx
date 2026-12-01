import { Link } from '@tanstack/react-router'
import { useEffect, useEffectEvent, useLayoutEffect, useRef } from 'react'

import { type DocumentEntry, type DocumentPage, shownScan } from '../../shared/document'
import { EmptySlot } from '../components/Field'
import { FrameBody } from '../components/Frame'
import { Notice } from '../components/Notice'
import { BackLink, TitleBar } from '../components/TitleBar'
import { EmptyScan, PageState, type PageStateName, pageState } from './DocumentView'
import { pageMarker, scannedSubtitle } from './pages'
import type { ScanState } from './sync'
import { ViewToggle } from './ViewToggle'

/** One document as a single text: every page's shown scan in reading order,
 * each after a marker that opens the page in the page-by-page reader.
 *
 * Every page's text stays in the DOM, because the browser's own find is the
 * search here, and it cannot reach a page that a virtualized list has not
 * drawn. */

export interface ReadingViewProps {
	document: DocumentEntry
	/** In reading order. */
	pages: readonly DocumentPage[]
	scans: ScanState
	/** The place of the page to open at, and the page in view after that. */
	place: number
	/** Called with the place of the page in view as the writer scrolls. */
	onPlace: (place: number) => void
}

export function ReadingView({
	document,
	pages,
	scans,
	place,
	onPlace,
}: ReadingViewProps) {
	const scroller = useRef<HTMLDivElement>(null)
	const opened = useRef(false)

	// Scrolls to `place` once, on the first render, because every later change
	// to `place` comes from the writer scrolling.
	useLayoutEffect(() => {
		if (opened.current) return
		opened.current = true
		if (place > 1) {
			scroller.current
				?.querySelector(`[data-place="${place}"]`)
				?.scrollIntoView({ block: 'start' })
		}
	}, [place])

	const reportPlace = useEffectEvent((inView: number) => {
		if (inView !== place) onPlace(inView)
	})

	useEffect(() => {
		const box = scroller.current
		if (box === null) return
		let frame = 0

		// The page in view is the last one whose marker has reached the top of the
		// scroll box. The markers come in reading order, so the loop stops at the
		// first one below that line.
		const settle = () => {
			frame = 0
			const line = box.getBoundingClientRect().top + 8
			let inView = 1
			for (const marker of box.querySelectorAll<HTMLElement>('[data-place]')) {
				if (marker.getBoundingClientRect().top > line) break
				inView = Number(marker.dataset.place)
			}
			reportPlace(inView)
		}
		const scrolled = () => {
			if (frame === 0) frame = requestAnimationFrame(settle)
		}

		box.addEventListener('scroll', scrolled, { passive: true })
		return () => {
			box.removeEventListener('scroll', scrolled)
			cancelAnimationFrame(frame)
		}
	}, [])

	return (
		<>
			<TitleBar
				back={<BackLink to="/documents">Documents</BackLink>}
				title={document.title}
				subtitle={scannedSubtitle(pages)}
				actions={<ViewToggle documentId={document.id} place={place} view="text" />}
			/>
			<FrameBody>
				<div className="min-h-0 flex-1 overflow-y-auto bg-surface" ref={scroller}>
					{/* The bottom padding is close to a screen tall, so that the last
					    page's marker can reach the top and count as the page in view. */}
					<article className="mx-auto flex max-w-[44rem] flex-col gap-8 px-6 pt-8 pb-[calc(100dvh-10rem)]">
						{pages.map((page, index) => (
							<ReadingPage
								documentId={document.id}
								failure={scans.failures.get(page.page) ?? null}
								key={page.page}
								page={page}
								place={index + 1}
								state={pageState(page, scans)}
							/>
						))}
					</article>
				</div>
			</FrameBody>
		</>
	)
}

/** What a page with no text to show says in its place, by its state. A scanned
 * page shows its text, and a failed one shows why. */
const emptyStates: Partial<Record<PageStateName, string>> = {
	missing: 'This page has no image yet.',
	unscanned: 'Not scanned yet.',
	waiting: 'Waiting to be scanned.',
	scanning: 'Scanning this page…',
}

/** What the marker of a page that already shows text says while the page is
 * scanned again. */
const againStates: Partial<Record<PageStateName, string>> = {
	waiting: 'waiting to scan again',
	scanning: 'scanning again',
}

function ReadingPage({
	documentId,
	page,
	place,
	state,
	failure,
}: {
	documentId: string
	page: DocumentPage
	place: number
	state: PageStateName
	failure: string | null
}) {
	const shown = shownScan(page)
	const again = shown === undefined ? undefined : againStates[state]
	const empty = shown === undefined ? emptyStates[state] : undefined

	return (
		<section aria-label={`Page ${place}`} className="flex flex-col gap-3">
			<header
				className="flex items-center gap-2 border-b border-rule pb-1"
				data-place={place}
			>
				<Link
					className="label-meta truncate text-muted underline decoration-transparent underline-offset-[3px] hover:text-ink hover:decoration-edge"
					params={{ documentId }}
					search={{ page: place }}
					title={`Open page ${place} in the page-by-page reader`}
					to="/documents/$documentId"
				>
					{pageMarker(place, page.label)}
				</Link>
				<PageState state={state} />
				{again === undefined ? null : <span className="label-meta">{again}</span>}
			</header>
			{failure === null ? null : <Notice>{failure}</Notice>}
			{empty === undefined ? null : (
				<EmptySlot className="min-h-[4rem]">{empty}</EmptySlot>
			)}
			{shown === undefined ? null : shown.text === '' ? (
				<EmptyScan scan={shown} />
			) : (
				<p className="font-serif text-15 leading-relaxed whitespace-pre-wrap text-ink">
					{shown.text}
				</p>
			)}
		</section>
	)
}
