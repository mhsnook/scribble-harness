import { Link } from '@tanstack/react-router'
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'

import { type DocumentEntry, type DocumentPage, shownScan } from '../../shared/document'
import { EmptySlot } from '../components/Field'
import { FrameBody } from '../components/Frame'
import { Notice } from '../components/Notice'
import { BackLink, TitleBar } from '../components/TitleBar'
import { pageMarker, scannedSubtitle } from './pages'
import { PageState, type PageStateName, pageState } from './PageState'
import { ScanText } from './ScanText'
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
	/** The place of the page to open at. */
	place: number
	/** Called with the place of the page in view once the writer stops
	 * scrolling. */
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
	const [openAt] = useState(place)
	const [inView, setInView] = useState(place)

	useLayoutEffect(() => {
		if (openAt > 1) {
			scroller.current
				?.querySelector(`[data-place="${openAt}"]`)
				?.scrollIntoView({ block: 'start' })
		}
	}, [openAt])

	// The page in view is the one whose section covers the top 1% of the scroll
	// box. Sections touch, with no gap between them, so the line always falls in
	// one once the first page has reached it. Observes again when the pages
	// change, so a page the room adds is observed too.
	useEffect(() => {
		const box = scroller.current
		if (box === null) return
		const observer = new IntersectionObserver(
			(entries) => {
				for (const entry of entries) {
					if (entry.isIntersecting && entry.target instanceof HTMLElement) {
						setInView(Number(entry.target.dataset.place))
					}
				}
			},
			{ root: box, rootMargin: '0px 0px -99% 0px' },
		)
		for (const section of box.querySelectorAll('[data-place]')) observer.observe(section)
		return () => observer.disconnect()
	}, [pages])

	const writePlace = useEffectEvent(() => {
		if (inView !== place) onPlace(inView)
	})

	// Writes the page to the URL once scrolling settles rather than on every page
	// crossed, because each write re-renders every marker's `Link`.
	useEffect(() => {
		const settled = setTimeout(writePlace, 150)
		return () => clearTimeout(settled)
	}, [inView])

	return (
		<>
			<TitleBar
				back={<BackLink to="/documents">Documents</BackLink>}
				title={document.title}
				subtitle={scannedSubtitle(pages)}
				actions={<ViewToggle />}
			/>
			<FrameBody>
				{/* A size container, so a page section can be sized against the scroll
				    box in `cqh`. */}
				<div
					className="[container-type:size] min-h-0 flex-1 overflow-y-auto bg-surface"
					ref={scroller}
				>
					<article className="mx-auto flex max-w-[44rem] flex-col px-6 pt-8">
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
	const empty = emptyStates[state]

	return (
		<section
			aria-label={`Page ${place}`}
			// The last page is at least one scroll box tall, so it can reach the top
			// and be the page in view however short its text is.
			className="flex flex-col gap-3 pb-8 last:min-h-[100cqh]"
			data-place={place}
		>
			<header className="flex items-center gap-2 border-b border-rule pb-1">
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
			{shown !== undefined ? (
				<ScanText scan={shown} />
			) : empty === undefined ? null : (
				<EmptySlot className="min-h-[4rem]">{empty}</EmptySlot>
			)}
		</section>
	)
}
