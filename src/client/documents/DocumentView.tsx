import { Sparkles } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import {
	costPer100Pages,
	DEFAULT_ENGINE,
	type DocumentDetail,
	type DocumentPage,
	type DocumentScan,
	ENGINES,
	type ScanEngine,
	scanEngineSchema,
	shownScan,
} from '../../shared/document'
import { Button } from '../components/Button'
import { Chip } from '../components/Chip'
import { EmptySlot, InlineInput } from '../components/Field'
import { FrameBody } from '../components/Frame'
import { Notice } from '../components/Notice'
import { BackLink, TitleBar } from '../components/TitleBar'
import { cx } from '../lib/cx'
import { dateAndTime } from '../lib/when'
import { pageImageUrl } from './api'
import type { ScanQueue } from './useDocuments'

/** One document, a page at a time: the page image beside the text a scan read
 * off it. */

export interface DocumentViewProps {
	detail: DocumentDetail
	page: number
	/** A page number, or a step from the current page. The caller clamps it to
	 * the document. */
	onPage: (page: number | ((current: number) => number)) => void
	queue: ScanQueue
	onChoose: (page: number, scanId: string) => void
	onDelete: () => void
	onRename: (title: string) => void
	failure?: string | null
}

export function DocumentView({
	detail,
	page,
	onPage,
	queue,
	onChoose,
	onDelete,
	onRename,
	failure = null,
}: DocumentViewProps) {
	const { document, pages } = detail
	const [engine, setEngine] = useState<ScanEngine>(DEFAULT_ENGINE)
	const [selected, setSelected] = useState<ReadonlySet<number>>(new Set())
	const current = pages[page - 1]

	const unscanned = pages
		.filter((one) => one.hasImage && one.scans.length === 0)
		.map((one) => one.page)
	const busy = queue.running.size + queue.queued.length

	const toggle = (which: number) =>
		setSelected((held) => {
			const next = new Set(held)
			if (!next.delete(which)) next.add(which)
			return next
		})

	const scanSelected = () => {
		queue.add(
			[...selected].toSorted((a, b) => a - b),
			engine,
		)
		setSelected(new Set())
	}

	useEffect(() => {
		const flip = (event: KeyboardEvent) => {
			if (event.target instanceof HTMLElement && event.target.closest('input, textarea'))
				return
			// Steps from the URL's page rather than this render's, so two quick
			// presses move two pages.
			if (event.key === 'ArrowLeft') onPage((current) => current - 1)
			if (event.key === 'ArrowRight') onPage((current) => current + 1)
		}
		window.addEventListener('keydown', flip)
		return () => window.removeEventListener('keydown', flip)
	}, [onPage])

	return (
		<>
			<TitleBar
				back={<BackLink to="/documents">Documents</BackLink>}
				title={
					<TitleInput key={document.title} onRename={onRename} title={document.title} />
				}
				subtitle={`${document.scannedCount} of ${document.pageCount} pages scanned`}
				actions={
					<>
						{busy === 0 ? null : (
							<>
								<span className="text-12 text-muted">
									scanning {queue.running.size}
									{queue.queued.length === 0 ? '' : ` · ${queue.queued.length} waiting`}
								</span>
								<Button onClick={queue.stop} size="sm" variant="quiet">
									stop
								</Button>
							</>
						)}
						<EnginePicker engine={engine} measured={pages} onPick={setEngine} />
						{selected.size > 0 ? (
							<Button onClick={scanSelected} size="sm" variant="accent">
								scan {selected.size} selected
							</Button>
						) : (
							<Button
								disabled={unscanned.length === 0}
								onClick={() => queue.add(unscanned, engine)}
								size="sm"
								variant="accent"
							>
								scan {unscanned.length} unscanned
							</Button>
						)}
					</>
				}
			/>
			<FrameBody row>
				<PageRail
					current={page}
					failures={queue.failures}
					onPage={onPage}
					onToggle={toggle}
					pages={pages}
					queued={queue.queued}
					running={queue.running}
					selected={selected}
				/>
				{current === undefined ? null : (
					<>
						<section className="flex min-w-0 flex-1 flex-col border-r border-rule bg-sunk">
							<PageImage documentId={document.id} page={current} />
						</section>
						<section className="flex min-w-0 flex-1 flex-col bg-surface">
							<PageText
								engine={engine}
								failure={queue.failures.get(current.page) ?? failure}
								onChoose={(scanId) => onChoose(current.page, scanId)}
								onDelete={onDelete}
								onScan={() => queue.add([current.page], engine)}
								page={current}
								scanning={
									queue.running.has(current.page) || queue.queued.includes(current.page)
								}
							/>
						</section>
					</>
				)}
			</FrameBody>
		</>
	)
}

/** Saves on Enter or on leaving the field, and Escape puts the saved name back.
 * Keyed on the saved title by its caller, so a save elsewhere resets the draft. */
function TitleInput({
	title,
	onRename,
}: {
	title: string
	onRename: (title: string) => void
}) {
	const [draft, setDraft] = useState(title)

	const save = () => {
		const next = draft.trim()
		if (next === '' || next === title) setDraft(title)
		else onRename(next)
	}

	return (
		<span className="block" onBlur={save}>
			<InlineInput
				className="[field-sizing:content] max-w-[40vw]"
				label="Document name"
				onChange={setDraft}
				onKeyDown={(event) => {
					if (event.key === 'Enter') event.currentTarget.blur()
					if (event.key === 'Escape') setDraft(title)
				}}
				value={draft}
			/>
		</span>
	)
}

function PageRail({
	pages,
	current,
	selected,
	running,
	queued,
	failures,
	onPage,
	onToggle,
}: {
	pages: readonly DocumentPage[]
	current: number
	selected: ReadonlySet<number>
	running: ReadonlySet<number>
	queued: readonly number[]
	failures: ReadonlyMap<number, string>
	onPage: (page: number) => void
	onToggle: (page: number) => void
}) {
	const active = useRef<HTMLLIElement>(null)

	useEffect(() => {
		active.current?.scrollIntoView({ block: 'nearest' })
	}, [current])

	return (
		<nav
			aria-label="Pages"
			className="w-36 shrink-0 overflow-y-auto border-r border-edge bg-sunk py-1"
		>
			<ol>
				{pages.map((one) => {
					const state = failures.has(one.page)
						? 'failed'
						: running.has(one.page)
							? 'scanning'
							: queued.includes(one.page)
								? 'waiting'
								: one.scans.length > 0
									? 'scanned'
									: one.hasImage
										? 'unscanned'
										: 'missing'

					return (
						<li
							className={cx(
								'flex items-center gap-2 px-2 py-1',
								one.page === current ? 'bg-hush' : 'hover:bg-hush/60',
							)}
							key={one.page}
							ref={one.page === current ? active : undefined}
						>
							<input
								aria-label={`Select page ${one.page}`}
								checked={selected.has(one.page)}
								className="accent-green"
								disabled={!one.hasImage}
								onChange={() => onToggle(one.page)}
								type="checkbox"
							/>
							<button
								className="flex flex-1 items-center justify-between text-left text-13 text-ink"
								onClick={() => onPage(one.page)}
								type="button"
							>
								<span>p. {one.page}</span>
								<PageState state={state} />
							</button>
						</li>
					)
				})}
			</ol>
		</nav>
	)
}

const stateLabel = {
	scanned: 'scanned',
	unscanned: 'not scanned',
	scanning: 'scanning',
	waiting: 'waiting',
	failed: 'failed',
	missing: 'no image',
} as const

function PageState({ state }: { state: keyof typeof stateLabel }) {
	return (
		<span
			aria-label={stateLabel[state]}
			className={cx(
				'size-2 rounded-full',
				state === 'scanned' && 'bg-green',
				state === 'unscanned' && 'border border-edge',
				(state === 'scanning' || state === 'waiting') && 'animate-pulse bg-faint',
				state === 'failed' && 'bg-accent-edge',
				state === 'missing' && 'border border-dashed border-faint',
			)}
			title={stateLabel[state]}
		/>
	)
}

function PageImage({ documentId, page }: { documentId: string; page: DocumentPage }) {
	if (!page.hasImage) {
		return (
			<EmptySlot className="m-4">
				This page's image wasn't stored. Add the PDF again to store it.
			</EmptySlot>
		)
	}

	return (
		<div className="min-h-0 flex-1 overflow-auto p-3">
			<img
				alt={`Page ${page.page} as scanned`}
				className="mx-auto w-full max-w-[44rem] border border-rule bg-surface shadow-frame"
				src={pageImageUrl(documentId, page.page)}
			/>
		</div>
	)
}

function PageText({
	page,
	engine,
	scanning,
	failure,
	onScan,
	onChoose,
	onDelete,
}: {
	page: DocumentPage
	engine: ScanEngine
	scanning: boolean
	failure: string | null
	onScan: () => void
	onChoose: (scanId: string) => void
	onDelete: () => void
}) {
	const shown = shownScan(page)

	return (
		<>
			<div className="flex shrink-0 flex-col gap-2 border-b border-rule px-4 py-2">
				<div className="flex items-center gap-2">
					<span className="text-13 font-medium text-ink">Page {page.page}</span>
					<Button
						className="ml-auto"
						disabled={!page.hasImage || scanning}
						onClick={onScan}
						size="sm"
					>
						{scanning
							? 'scanning…'
							: page.scans.length === 0
								? `scan with ${ENGINES[engine].label}`
								: `scan again with ${ENGINES[engine].label}`}
					</Button>
				</div>
				{page.scans.length < 2 ? null : (
					<div className="flex flex-wrap items-center gap-1.5">
						<span className="label-meta mr-1">scans</span>
						{page.scans.map((scan) => (
							<Chip
								interactive
								key={scan.id}
								onClick={() => onChoose(scan.id)}
								title={`Show this scan, from ${dateAndTime(scan.createdAt)}`}
								variant={scan.id === shown?.id ? 'solid' : 'outline'}
							>
								{ENGINES[scan.engine].label} · {dateAndTime(scan.createdAt)}
							</Chip>
						))}
					</div>
				)}
			</div>
			<div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 py-4">
				{failure === null ? null : <Notice>{failure}</Notice>}
				{shown === undefined ? (
					<EmptySlot className="min-h-[5rem]">
						Not scanned yet — scan this page and its text appears here
					</EmptySlot>
				) : (
					<>
						<p className="font-serif text-15 leading-relaxed whitespace-pre-wrap text-ink">
							{shown.text === '' ? '(The model read no text on this page.)' : shown.text}
						</p>
						<ScanMeta scan={shown} />
					</>
				)}
				<div className="mt-auto pt-6">
					<Button onClick={onDelete} size="sm" variant="link">
						delete this document
					</Button>
				</div>
			</div>
		</>
	)
}

function ScanMeta({ scan }: { scan: DocumentScan }) {
	if (scan.inputTokens === null || scan.outputTokens === null) {
		return (
			<p className="label-meta">{ENGINES[scan.engine].label} reported no token counts</p>
		)
	}
	const { inputPrice, outputPrice } = ENGINES[scan.engine]
	const usd =
		(scan.inputTokens * inputPrice + scan.outputTokens * outputPrice) / 1_000_000

	return (
		<p className="label-meta">
			{ENGINES[scan.engine].label} · {scan.inputTokens.toLocaleString('en-GB')} tokens in
			· {scan.outputTokens.toLocaleString('en-GB')} out · ${usd.toFixed(4)}
		</p>
	)
}

function EnginePicker({
	engine,
	measured,
	onPick,
}: {
	engine: ScanEngine
	measured: readonly DocumentPage[]
	onPick: (engine: ScanEngine) => void
}) {
	const [open, setOpen] = useState(false)
	const held = useRef<HTMLDivElement>(null)

	useEffect(() => {
		if (!open) return
		const close = (event: PointerEvent | KeyboardEvent) => {
			if (
				event instanceof KeyboardEvent
					? event.key === 'Escape'
					: !held.current?.contains(event.target as Node)
			) {
				setOpen(false)
			}
		}
		window.addEventListener('pointerdown', close)
		window.addEventListener('keydown', close)
		return () => {
			window.removeEventListener('pointerdown', close)
			window.removeEventListener('keydown', close)
		}
	}, [open])

	const scans = measured.flatMap((page) => page.scans)

	return (
		<div className="relative" ref={held}>
			<button
				aria-expanded={open}
				aria-label="Use a fancier model"
				className={cx(
					'flex h-6 items-center gap-1 rounded-full px-1.5 text-12 transition-colors',
					engine === DEFAULT_ENGINE ? 'text-faint hover:text-ink' : 'bg-hush text-ink',
				)}
				onClick={() => setOpen((was) => !was)}
				title="Use a fancier model"
				type="button"
			>
				<Sparkles aria-hidden className="size-3.5" />
				{engine === DEFAULT_ENGINE ? null : ENGINES[engine].label}
			</button>
			{open ? (
				<ul className="absolute top-full right-0 z-10 mt-1 w-72 rounded-md border border-edge bg-surface p-1 shadow-frame">
					{scanEngineSchema.options.map((option) => {
						const cost = costPer100Pages(
							option,
							scans.filter((scan) => scan.engine === option),
						)
						return (
							<li key={option}>
								<button
									className={cx(
										'flex w-full flex-col items-start gap-0.5 rounded px-2.5 py-1.5 text-left hover:bg-hush',
										option === engine && 'bg-hush',
									)}
									onClick={() => {
										onPick(option)
										setOpen(false)
									}}
									type="button"
								>
									<span className="text-13 text-ink">
										{ENGINES[option].label}
										{option === DEFAULT_ENGINE ? (
											<span className="text-faint"> · default</span>
										) : null}
									</span>
									<span className="text-12 text-muted">
										≈ ${cost.usd.toFixed(2)} per 100 pages
										<span className="text-faint">
											{cost.measuredFrom === 0
												? ' · estimate'
												: ` · from ${cost.measuredFrom} scan${cost.measuredFrom === 1 ? '' : 's'}`}
										</span>
									</span>
								</button>
							</li>
						)
					})}
				</ul>
			) : null}
		</div>
	)
}
