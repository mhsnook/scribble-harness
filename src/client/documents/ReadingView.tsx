import { Link } from '@tanstack/react-router'
import { ImageIcon } from 'lucide-react'
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'

import { type DocumentEntry, type DocumentPage, shownScan } from '../../shared/document'
import { Button } from '../components/Button'
import { Dialog } from '../components/Dialog'
import { EmptySlot } from '../components/Field'
import { FrameBody } from '../components/Frame'
import { Notice } from '../components/Notice'
import { BackLink, TitleBar } from '../components/TitleBar'
import { cx } from '../lib/cx'
import { PagePicture } from './PagePicture'
import { pageMarker, scannedSubtitle } from './pages'
import { PageState, type PageStateName, pageState } from './PageState'
import { ScanText } from './ScanText'
import type { ScanState } from './sync'
import { ViewToggle } from './ViewToggle'

/** One document as a single text: an index of its pages on the left, every
 * page's shown scan in reading order in the middle, and the image of the page
 * in view on the right.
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
	const [showImage, setShowImage] = useState(loadShowImage)
	/** The key of the page whose image is open in the dialog. A key rather than
	 * a place, so the dialog keeps its page when the room reorders the pages. */
	const [enlarged, setEnlarged] = useState<number | null>(null)
	const enlargedAt = pages.findIndex((page) => page.page === enlarged)
	// The panel follows `place`, which settles after scrolling stops, so a fast
	// scroll does not fetch the image of every page it passes.
	const pictured = pages[place - 1]

	const scrollTo = (to: number) =>
		scroller.current
			?.querySelector(`[data-place="${to}"]`)
			?.scrollIntoView({ block: 'start' })

	useLayoutEffect(() => {
		if (openAt > 1) scrollTo(openAt)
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

	const toggleImage = () => {
		setShowImage(!showImage)
		saveShowImage(!showImage)
	}

	return (
		<>
			<TitleBar
				back={<BackLink to="/documents">Documents</BackLink>}
				title={document.title}
				subtitle={scannedSubtitle(pages)}
				actions={
					<>
						<Button
							aria-pressed={showImage}
							onClick={toggleImage}
							pressed={showImage}
							size="sm"
							title={showImage ? 'Hide the page image' : 'Show the page image'}
						>
							<ImageIcon aria-hidden className="size-3.5" />
							page image
						</Button>
						<ViewToggle />
					</>
				}
			/>
			<FrameBody row>
				<PageIndex current={inView} onPick={scrollTo} pages={pages} scans={scans} />
				{/* A size container, so a page section can be sized against the scroll
				    box in `cqh`. */}
				<div
					className="[container-type:size] min-w-0 flex-[3] overflow-y-auto bg-surface"
					ref={scroller}
				>
					<article className="mx-auto flex max-w-[44rem] flex-col px-6 pt-8">
						{pages.map((page, index) => (
							<ReadingPage
								documentId={document.id}
								failure={scans.failures.get(page.page) ?? null}
								key={page.page}
								onEnlarge={setEnlarged}
								page={page}
								place={index + 1}
								state={pageState(page, scans)}
							/>
						))}
					</article>
				</div>
				{showImage && pictured !== undefined ? (
					<section
						aria-label={`Image of page ${place}`}
						className="flex min-w-0 flex-[2] flex-col border-l border-rule bg-sunk"
					>
						{pictured.hasImage ? (
							<div className="min-h-0 flex-1 overflow-auto p-3">
								<button
									className="block w-full cursor-zoom-in"
									onClick={() => setEnlarged(pictured.page)}
									title={`Enlarge page ${place}`}
									type="button"
								>
									<PagePicture
										className="w-full"
										documentId={document.id}
										pageKey={pictured.page}
										place={place}
									/>
								</button>
							</div>
						) : (
							<EmptySlot className="m-4">This page has no image yet.</EmptySlot>
						)}
					</section>
				) : null}
			</FrameBody>
			<EnlargedPage
				documentId={document.id}
				onClose={() => setEnlarged(null)}
				page={pages[enlargedAt]}
				place={enlargedAt + 1}
			/>
		</>
	)
}

const SHOW_IMAGE_KEY = 'scribble:reading:show-image'

function loadShowImage(): boolean {
	try {
		return window.localStorage.getItem(SHOW_IMAGE_KEY) !== 'hidden'
	} catch {
		return true
	}
}

function saveShowImage(shown: boolean): void {
	try {
		window.localStorage.setItem(SHOW_IMAGE_KEY, shown ? 'shown' : 'hidden')
	} catch {
		// Held for this session.
	}
}

/** Every page by its marker and state, with the page in view marked. Picking a
 * page scrolls the text to it. */
function PageIndex({
	pages,
	scans,
	current,
	onPick,
}: {
	pages: readonly DocumentPage[]
	scans: ScanState
	current: number
	onPick: (place: number) => void
}) {
	return (
		<nav
			aria-label="Pages"
			className="flex w-40 shrink-0 flex-col border-r border-edge bg-sunk"
		>
			<ol className="min-h-0 flex-1 overflow-y-auto py-1">
				{pages.map((page, index) => (
					<PageIndexRow
						current={index + 1 === current}
						key={page.page}
						label={page.label}
						onPick={onPick}
						place={index + 1}
						state={pageState(page, scans)}
					/>
				))}
			</ol>
		</nav>
	)
}

function PageIndexRow({
	place,
	label,
	state,
	current,
	onPick,
}: {
	place: number
	label: string | null
	state: PageStateName
	current: boolean
	onPick: (place: number) => void
}) {
	const row = useRef<HTMLLIElement>(null)

	useEffect(() => {
		if (current) row.current?.scrollIntoView({ block: 'nearest' })
	}, [current])

	return (
		<li ref={row}>
			<button
				aria-current={current ? 'location' : undefined}
				className={cx(
					'flex w-full items-center justify-between gap-1.5 px-3 py-1 text-left text-13 text-ink',
					current ? 'bg-hush' : 'hover:bg-hush/60',
				)}
				onClick={() => onPick(place)}
				type="button"
			>
				<span className="truncate">{pageMarker(place, label)}</span>
				<PageState state={state} />
			</button>
		</li>
	)
}

/** A page's image, large, over the reading view. */
function EnlargedPage({
	documentId,
	page,
	place,
	onClose,
}: {
	documentId: string
	page: DocumentPage | undefined
	place: number
	onClose: () => void
}) {
	return (
		<Dialog
			actions={
				<>
					<Link
						className="mr-auto self-center text-13 text-muted underline decoration-edge underline-offset-[3px] hover:text-ink"
						params={{ documentId }}
						search={{ page: place }}
						to="/documents/$documentId"
					>
						open page by page
					</Link>
					<Button onClick={onClose} size="sm">
						close
					</Button>
				</>
			}
			className="w-[min(56rem,calc(100vw-2rem))]"
			onClose={onClose}
			open={page !== undefined}
			title={page === undefined ? '' : pageMarker(place, page.label)}
		>
			{page === undefined ? null : (
				<PagePicture
					className="max-h-[calc(100dvh-12rem)] max-w-full"
					documentId={documentId}
					pageKey={page.page}
					place={place}
				/>
			)}
		</Dialog>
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
	onEnlarge,
}: {
	documentId: string
	page: DocumentPage
	place: number
	state: PageStateName
	failure: string | null
	/** Opens a page's image in the dialog, by key. */
	onEnlarge: (key: number) => void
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
				{page.hasImage ? (
					<button
						aria-label={`Enlarge the image of page ${place}`}
						className="ml-auto rounded p-0.5 text-faint hover:text-ink"
						onClick={() => onEnlarge(page.page)}
						title={`Enlarge the image of page ${place}`}
						type="button"
					>
						<ImageIcon aria-hidden className="size-3.5" />
					</button>
				) : null}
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
