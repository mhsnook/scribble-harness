import {
	closestCenter,
	DndContext,
	type DragEndEvent,
	KeyboardSensor,
	PointerSensor,
	useSensor,
	useSensors,
} from '@dnd-kit/core'
import {
	arrayMove,
	SortableContext,
	sortableKeyboardCoordinates,
	useSortable,
	verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { GripVertical, Sparkles } from 'lucide-react'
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
import { AddPagesDialog } from './AddPagesDialog'
import { pageImageUrl } from './api'
import { FileDrop } from './FileDrop'
import { imageExtensions, planUpload } from './pages'
import type { PageAdding, ScanQueue } from './useDocuments'

/** One document, a page at a time: the page image beside the text a scan read
 * off it.
 *
 * A page has two numbers. Its key (`DocumentPage.page`) is what its image and
 * scans are stored under, and never changes. Its place is where it sits in the
 * reading order, counted from 1, and is what the writer sees and the URL holds. */

export interface DocumentViewProps {
	detail: DocumentDetail
	/** The place of the page on screen. */
	place: number
	/** A place, or a step from the current place. The caller clamps it to the
	 * document. */
	onPlace: (place: number | ((current: number) => number)) => void
	/** Every page key, in the new reading order. */
	onReorder: (keys: number[]) => void
	adding: PageAdding
	/** Stores an image for a page that has none, by key. */
	onFill: (key: number, image: File) => void
	/** The key of the page whose image is being stored. */
	filling: number | null
	queue: ScanQueue
	onChoose: (page: number, scanId: string) => void
	onDelete: () => void
	onRename: (title: string) => void
	failure?: string | null
}

export function DocumentView({
	detail,
	place,
	onPlace,
	onReorder,
	adding,
	onFill,
	filling,
	queue,
	onChoose,
	onDelete,
	onRename,
	failure = null,
}: DocumentViewProps) {
	const { document, pages } = detail
	const [engine, setEngine] = useState<ScanEngine>(DEFAULT_ENGINE)
	const [selected, setSelected] = useState<ReadonlySet<number>>(new Set())
	const [dropped, setDropped] = useState<File[] | null>(null)
	const [refusal, setRefusal] = useState<string | null>(null)
	const current = pages[place - 1]

	const offer = (files: File[]) => {
		const plan = planUpload(files)
		if (plan.kind === 'images') {
			setRefusal(null)
			setDropped(plan.files)
		} else {
			setRefusal(
				plan.kind === 'pdf'
					? 'Only images can be added to a document. Add a PDF from the Documents list.'
					: plan.reason,
			)
		}
	}

	const reorder = (keys: number[]) => {
		onReorder(keys)
		// Follows the page on screen to its new place, so a drag never swaps
		// the page out from under the writer.
		if (current !== undefined) onPlace(keys.indexOf(current.page) + 1)
	}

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
			if (event.key === 'ArrowLeft') onPlace((held) => held - 1)
			if (event.key === 'ArrowRight') onPlace((held) => held + 1)
		}
		window.addEventListener('keydown', flip)
		return () => window.removeEventListener('keydown', flip)
	}, [onPlace])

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
			<FileDrop
				disabled={adding.progress !== null}
				label="Drop images to add them as pages"
				onFiles={offer}
			>
				<FrameBody row>
					<PageRail
						adding={adding.progress}
						current={place}
						failures={queue.failures}
						onAddFiles={offer}
						onPlace={onPlace}
						onReorder={reorder}
						onToggle={toggle}
						pages={pages}
						queued={queue.queued}
						running={queue.running}
						selected={selected}
					/>
					{current === undefined ? null : (
						<>
							<section className="flex min-w-0 flex-1 flex-col border-r border-rule bg-sunk">
								<PageImage
									documentId={document.id}
									filling={filling === current.page}
									onFill={(image) => onFill(current.page, image)}
									page={current}
									place={place}
								/>
							</section>
							<section className="flex min-w-0 flex-1 flex-col bg-surface">
								<PageText
									engine={engine}
									failure={
										queue.failures.get(current.page) ??
										refusal ??
										adding.failure ??
										failure
									}
									onChoose={(scanId) => onChoose(current.page, scanId)}
									onDelete={onDelete}
									onScan={() => queue.add([current.page], engine)}
									page={current}
									place={place}
									scanning={
										queue.running.has(current.page) || queue.queued.includes(current.page)
									}
								/>
							</section>
						</>
					)}
				</FrameBody>
			</FileDrop>
			<AddPagesDialog
				current={place}
				files={dropped}
				onAdd={(after) => {
					if (dropped !== null) void adding.add(dropped, after)
					setDropped(null)
				}}
				onCancel={() => setDropped(null)}
				pageCount={pages.length}
			/>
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

type PageMarks = {
	selected: ReadonlySet<number>
	running: ReadonlySet<number>
	queued: readonly number[]
	failures: ReadonlyMap<number, string>
}

/** The page list. Rows reorder by dragging their grip, or by focusing the grip
 * and using Space and the arrow keys. */
function PageRail({
	pages,
	current,
	adding,
	onPlace,
	onReorder,
	onToggle,
	onAddFiles,
	...marks
}: PageMarks & {
	pages: readonly DocumentPage[]
	current: number
	adding: PageAdding['progress']
	onPlace: (place: number) => void
	onReorder: (keys: number[]) => void
	onToggle: (key: number) => void
	onAddFiles: (files: File[]) => void
}) {
	const keys = pages.map((page) => page.page)
	const sensors = useSensors(
		// A short travel before a drag starts, so a click on a row still selects it.
		useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
		useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
	)

	const dropped = ({ active, over }: DragEndEvent) => {
		if (over === null || active.id === over.id) return
		onReorder(
			arrayMove(keys, keys.indexOf(Number(active.id)), keys.indexOf(Number(over.id))),
		)
	}

	return (
		<nav
			aria-label="Pages"
			className="flex w-40 shrink-0 flex-col border-r border-edge bg-sunk"
		>
			<DndContext
				collisionDetection={closestCenter}
				onDragEnd={dropped}
				sensors={sensors}
			>
				<SortableContext items={keys} strategy={verticalListSortingStrategy}>
					<ol className="min-h-0 flex-1 overflow-y-auto py-1">
						{pages.map((page, at) => (
							<PageRow
								current={at + 1 === current}
								key={page.page}
								marks={marks}
								onPlace={() => onPlace(at + 1)}
								onToggle={() => onToggle(page.page)}
								page={page}
								place={at + 1}
							/>
						))}
					</ol>
				</SortableContext>
			</DndContext>
			<div className="shrink-0 border-t border-rule p-2">
				{adding === null ? (
					<label className="block cursor-pointer rounded px-1 py-0.5 text-12 text-muted hover:text-ink">
						+ add pages
						<input
							accept={imageExtensions}
							className="sr-only"
							multiple
							onChange={(event) => {
								const files = [...(event.target.files ?? [])]
								event.target.value = ''
								if (files.length > 0) onAddFiles(files)
							}}
							type="file"
						/>
					</label>
				) : (
					<p className="px-1 text-12 text-muted">
						Adding page {adding.done} of {adding.total}…
					</p>
				)}
			</div>
		</nav>
	)
}

function PageRow({
	page,
	place,
	current,
	marks,
	onPlace,
	onToggle,
}: {
	page: DocumentPage
	place: number
	current: boolean
	marks: PageMarks
	onPlace: () => void
	onToggle: () => void
}) {
	const sortable = useSortable({ id: page.page })
	const row = useRef<HTMLLIElement | null>(null)

	useEffect(() => {
		if (current) row.current?.scrollIntoView({ block: 'nearest' })
	}, [current])

	const state = marks.failures.has(page.page)
		? 'failed'
		: marks.running.has(page.page)
			? 'scanning'
			: marks.queued.includes(page.page)
				? 'waiting'
				: page.scans.length > 0
					? 'scanned'
					: page.hasImage
						? 'unscanned'
						: 'missing'

	return (
		<li
			className={cx(
				'flex items-center gap-1.5 px-1.5 py-1',
				current ? 'bg-hush' : 'hover:bg-hush/60',
				sortable.isDragging && 'relative z-10 bg-surface shadow-frame',
			)}
			ref={(node) => {
				row.current = node
				sortable.setNodeRef(node)
			}}
			style={{
				transform: CSS.Translate.toString(sortable.transform),
				transition: sortable.transition,
			}}
		>
			<button
				aria-label={`Move page ${place}`}
				className="cursor-grab touch-none text-faint hover:text-ink active:cursor-grabbing"
				type="button"
				{...sortable.attributes}
				{...sortable.listeners}
			>
				<GripVertical aria-hidden className="size-3.5" />
			</button>
			<input
				aria-label={`Select page ${place}`}
				checked={marks.selected.has(page.page)}
				className="accent-green"
				disabled={!page.hasImage}
				onChange={onToggle}
				type="checkbox"
			/>
			<button
				className="flex flex-1 items-center justify-between text-left text-13 text-ink"
				onClick={onPlace}
				type="button"
			>
				<span>p. {place}</span>
				<PageState state={state} />
			</button>
		</li>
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

function PageImage({
	documentId,
	page,
	place,
	filling,
	onFill,
}: {
	documentId: string
	page: DocumentPage
	place: number
	filling: boolean
	onFill: (image: File) => void
}) {
	if (!page.hasImage) {
		return (
			<EmptySlot className="m-4 flex-col gap-2">
				<span>This page has no image yet.</span>
				{filling ? (
					<span>Storing the image…</span>
				) : (
					<label className="cursor-pointer text-ink underline decoration-edge underline-offset-[3px] hover:decoration-ink/40">
						Choose an image for page {place}
						<input
							accept={imageExtensions}
							className="sr-only"
							onChange={(event) => {
								const file = event.target.files?.[0]
								event.target.value = ''
								if (file !== undefined) onFill(file)
							}}
							type="file"
						/>
					</label>
				)}
			</EmptySlot>
		)
	}

	return (
		<div className="min-h-0 flex-1 overflow-auto p-3">
			<img
				alt={`Page ${place} as scanned`}
				className="mx-auto w-full max-w-[44rem] border border-rule bg-surface shadow-frame"
				src={pageImageUrl(documentId, page.page)}
			/>
		</div>
	)
}

function PageText({
	page,
	place,
	engine,
	scanning,
	failure,
	onScan,
	onChoose,
	onDelete,
}: {
	page: DocumentPage
	place: number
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
					<span className="text-13 font-medium text-ink">Page {place}</span>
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
