import { Link } from '@tanstack/react-router'
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react'
import {
	Fragment,
	useDeferredValue,
	useEffect,
	useEffectEvent,
	useLayoutEffect,
	useRef,
	useState,
} from 'react'

import { type DocumentEntry, type DocumentPage, shownScan } from '../../shared/document'
import { Button, buttonClass } from '../components/Button'
import { EmptySlot, TextField } from '../components/Field'
import { FrameBody } from '../components/Frame'
import { Notice } from '../components/Notice'
import { BackLink, TitleBar } from '../components/TitleBar'
import { cx } from '../lib/cx'
import { EmptyScan, PageState, type PageStateName, pageState } from './DocumentView'
import { pageMarker } from './pages'
import {
	findMatches,
	heldMatch,
	type Match,
	matchCount,
	matchesByPage,
	segments,
	stepMatch,
} from './reading'
import type { ScanState } from './sync'
import { ViewToggle } from './ViewToggle'

/** One document as a single text: every page's shown scan in reading order,
 * each after a marker that opens the page in the page-by-page reader, with a
 * search over all of it. */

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
	const [searching, setSearching] = useState(false)
	const [query, setQuery] = useState('')
	const [current, setCurrent] = useState(0)
	const [focusAsks, setFocusAsks] = useState(0)
	const scroller = useRef<HTMLDivElement>(null)
	const field = useRef<HTMLInputElement>(null)
	const opened = useRef(false)

	// The search reads a deferred query, so typing stays quick in a long
	// document while the highlights catch up.
	const searched = useDeferredValue(searching ? query : '')
	const matches = findMatches(
		pages.map((page) => ({ key: page.page, text: shownScan(page)?.text ?? '' })),
		searched,
	)
	const byPage = matchesByPage(matches)
	const at = heldMatch(current, matches.length)
	const atPlace =
		at === -1 ? null : pages.findIndex((page) => page.page === matches[at].page) + 1
	const scannedCount = pages.filter((page) => page.scans.length > 0).length

	const openSearch = () => {
		setSearching(true)
		setFocusAsks((asks) => asks + 1)
	}

	const closeSearch = () => {
		setSearching(false)
		scroller.current?.focus({ preventScroll: true })
	}

	useEffect(() => {
		const find = (event: KeyboardEvent) => {
			if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'f') return
			// Takes the shortcut over from the browser's own find, so the match
			// count and the jump to a match's page come from this search.
			event.preventDefault()
			openSearch()
		}
		window.addEventListener('keydown', find)
		return () => window.removeEventListener('keydown', find)
	}, [])

	useEffect(() => {
		if (focusAsks === 0) return
		field.current?.focus()
		field.current?.select()
	}, [focusAsks])

	// Runs again on a new query as well as on a step, so the first match of the
	// new query comes into view even though its index is still 0.
	useEffect(() => {
		if (at === -1) return
		scroller.current
			?.querySelector(`[data-match="${at}"]`)
			?.scrollIntoView({ block: 'center' })
	}, [at, searched])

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
		// scroll box, which is the page the writer is reading at the top. The
		// markers come in reading order, so the loop stops at the first one below
		// that line.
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
				subtitle={`${scannedCount} of ${pages.length} pages scanned`}
				actions={
					<>
						<Button
							aria-label="Search the text"
							onClick={openSearch}
							size="sm"
							title="Search the text (Ctrl+F or ⌘F)"
							variant="quiet"
						>
							<Search aria-hidden className="size-3.5" />
						</Button>
						<ViewToggle documentId={document.id} place={place} view="text" />
					</>
				}
			/>
			<FrameBody className="relative">
				{searching ? (
					<div
						className="absolute top-2 right-4 z-10 flex items-center gap-1 rounded-md border border-edge bg-surface p-1.5 shadow-frame"
						role="search"
					>
						<TextField
							className="w-72"
							hiddenLabel="Search the text"
							onChange={(next) => {
								setQuery(next)
								setCurrent(0)
							}}
							onKeyDown={(event) => {
								if (event.key === 'Enter') {
									event.preventDefault()
									setCurrent(stepMatch(at, matches.length, event.shiftKey ? -1 : 1))
								}
								if (event.key === 'Escape') closeSearch()
							}}
							placeholder="Search the text"
							ref={field}
							size="sm"
							suffix={
								<span
									aria-live="polite"
									className="shrink-0 text-12 text-faint tabular-nums"
								>
									{matchCount(searched, at, matches.length)}
								</span>
							}
							value={query}
						/>
						<Button
							aria-label="Previous match"
							disabled={matches.length === 0}
							onClick={() => setCurrent(stepMatch(at, matches.length, -1))}
							size="sm"
							title="Previous match (Shift+Enter)"
							variant="quiet"
						>
							<ChevronUp aria-hidden className="size-3.5" />
						</Button>
						<Button
							aria-label="Next match"
							disabled={matches.length === 0}
							onClick={() => setCurrent(stepMatch(at, matches.length, 1))}
							size="sm"
							title="Next match (Enter)"
							variant="quiet"
						>
							<ChevronDown aria-hidden className="size-3.5" />
						</Button>
						{atPlace === null ? null : (
							<Link
								className={buttonClass({ size: 'sm', variant: 'quiet' })}
								params={{ documentId: document.id }}
								search={{ page: atPlace }}
								title="Open the page with this match in the page-by-page reader"
								to="/documents/$documentId"
							>
								open page {atPlace}
							</Link>
						)}
						<Button
							aria-label="Close search"
							onClick={closeSearch}
							size="sm"
							title="Close search (Esc)"
							variant="quiet"
						>
							<X aria-hidden className="size-3.5" />
						</Button>
					</div>
				) : null}
				<div
					className="min-h-0 flex-1 overflow-y-auto bg-surface outline-none"
					ref={scroller}
					tabIndex={-1}
				>
					<article className="mx-auto flex max-w-[44rem] flex-col gap-8 px-6 pt-14 pb-[40vh]">
						{pages.map((page, index) => (
							<ReadingPage
								current={matches[at]?.page === page.page ? at : null}
								documentId={document.id}
								failure={scans.failures.get(page.page) ?? null}
								key={page.page}
								matches={byPage.get(page.page) ?? noMatches}
								onPick={setCurrent}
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

const noMatches: readonly Match[] = []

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
	matches,
	current,
	onPick,
}: {
	documentId: string
	page: DocumentPage
	place: number
	state: PageStateName
	failure: string | null
	/** This page's matches, in order. */
	matches: readonly Match[]
	/** The current match, when it is on this page. */
	current: number | null
	onPick: (match: number) => void
}) {
	const shown = shownScan(page)
	const again = shown === undefined ? undefined : againStates[state]
	const empty = emptyStates[state]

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
			{shown === undefined ? (
				empty === undefined ? null : (
					<EmptySlot className="min-h-[4rem]">{empty}</EmptySlot>
				)
			) : shown.text === '' ? (
				<EmptyScan scan={shown} />
			) : (
				<p className="font-serif text-15 leading-relaxed whitespace-pre-wrap text-ink">
					{segments(shown.text, matches).map(({ text, match }, at) =>
						match === null ? (
							<Fragment key={at}>{text}</Fragment>
						) : (
							<mark
								className={cx(
									'cursor-pointer rounded-sm',
									match === current ? 'bg-green text-green-ink' : 'bg-sage text-ink',
								)}
								data-match={match}
								key={at}
								onClick={() => onPick(match)}
							>
								{text}
							</mark>
						),
					)}
				</p>
			)}
		</section>
	)
}
