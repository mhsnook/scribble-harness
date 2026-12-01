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
	type DocumentEntry,
	type DocumentPage,
	type DocumentScan,
	ENGINES,
	type ScanEngine,
	scanCost,
	scanEngineSchema,
	shownScan,
} from '../../shared/document'
import { Button } from '../components/Button'
import { Chip } from '../components/Chip'
import { Dialog } from '../components/Dialog'
import { EmptySlot } from '../components/Field'
import { FileDrop } from '../components/FileDrop'
import { FilePick } from '../components/FilePick'
import { FrameBody } from '../components/Frame'
import { Notice } from '../components/Notice'
import { BackLink, TitleBar } from '../components/TitleBar'
import { cx } from '../lib/cx'
import { dateAndTime } from '../lib/when'
import { AddPagesDialog } from './AddPagesDialog'
import { pageImageUrl } from './api'
import { imageExtensions, pageMarker, planUpload } from './pages'
import { RenameButton, RenameField } from './RenameField'
import type { ScanState } from './sync'
import type { PageAdding } from './useDocuments'
import { ViewToggle } from './ViewToggle'

/** One document, a page at a time: the page image beside the text a scan read
 * off it.
 *
 * A page has two numbers. Its key (`DocumentPage.page`) is what its image and
 * scans are stored under, and never changes. Its place is where it sits in the
 * reading order, counted from 1, and is what the writer sees and the URL holds. */

/** The room's scan state, and the calls that ask it to scan or stop. */
export type Scans = ScanState & {
	add: (keys: readonly number[], engine: ScanEngine) => void
	stop: () => void
}

export interface DocumentViewProps {
	document: DocumentEntry
	/** In reading order. */
	pages: readonly DocumentPage[]
	/** The place of the page on screen. */
	place: number
	/** A place, or a step from the current place. The caller clamps it to the
	 * document. */
	onPlace: (place: number | ((current: number) => number)) => void
	/** Moves the page with `key` to right after `afterPage`, or first when it is
	 * null. `order` is every key as the writer dropped them, for showing the move
	 * before the room confirms it. */
	onMove: (key: number, afterPage: number | null, order: number[]) => void
	adding: PageAdding
	/** Stores an image for a page that has none, by key. */
	onFill: (key: number, image: File) => void
	/** The key of the page whose image is being stored. */
	filling: number | null
	scans: Scans
	onChoose: (page: number, scanId: string) => void
	/** Names a page by key. An empty name clears it. */
	onName: (page: number, label: string) => void
	/** Deletes the whole document, after the caller confirms. */
	onDelete: () => void
	/** Deletes one page by key. The view confirms first. */
	onDeletePage: (key: number) => void
	onRename: (title: string) => void
	failure?: string | null
}

export function DocumentView({
	document,
	pages,
	place,
	onPlace,
	onMove,
	adding,
	onFill,
	filling,
	scans,
	onChoose,
	onName,
	onDelete,
	onDeletePage,
	onRename,
	failure = null,
}: DocumentViewProps) {
	const [engine, setEngine] = useState<ScanEngine>(DEFAULT_ENGINE)
	const [selected, setSelected] = useState<ReadonlySet<number>>(new Set())
	const [dropped, setDropped] = useState<File[] | null>(null)
	const [refusal, setRefusal] = useState<string | null>(null)
	const [renaming, setRenaming] = useState(false)
	const [deletingPage, setDeletingPage] = useState(false)
	const current = pages[place - 1]

	const offer = (files: File[]) => {
		const plan = planUpload(files)
		setRefusal(
			plan.kind === 'images'
				? null
				: plan.kind === 'pdf'
					? 'Only images can be added to a document. Add a PDF from the Documents list.'
					: plan.reason,
		)
		if (plan.kind === 'images') setDropped(plan.files)
	}

	const move = (key: number, afterPage: number | null, order: number[]) => {
		onMove(key, afterPage, order)
		// Follows the page on screen to its new place, so a drag never swaps
		// the page out from under the writer.
		if (current !== undefined) onPlace(order.indexOf(current.page) + 1)
	}

	const scannedCount = pages.filter((one) => one.scans.length > 0).length
	const unscanned = pages
		.filter(
			(one) =>
				one.hasImage &&
				one.scans.length === 0 &&
				!scans.queued.has(one.page) &&
				!scans.running.has(one.page),
		)
		.map((one) => one.page)
	const busy = scans.running.size + scans.queued.size

	const toggle = (which: number) =>
		setSelected((held) => {
			const next = new Set(held)
			if (!next.delete(which)) next.add(which)
			return next
		})

	const scanSelected = () => {
		scans.add(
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
					renaming ? (
						<RenameField
							className="w-[min(32rem,40vw)]"
							onDone={(title) => {
								setRenaming(false)
								if (title !== null) onRename(title)
							}}
							title={document.title}
						/>
					) : (
						<span className="flex items-center gap-1.5">
							{document.title}
							<RenameButton onClick={() => setRenaming(true)} title={document.title} />
						</span>
					)
				}
				subtitle={`${scannedCount} of ${pages.length} pages scanned`}
				actions={
					<>
						<ViewToggle documentId={document.id} place={place} view="pages" />
						{busy === 0 ? null : (
							<>
								<span className="text-12 text-muted">
									scanning {scans.running.size}
									{scans.queued.size === 0 ? '' : ` · ${scans.queued.size} waiting`}
								</span>
								<Button onClick={scans.stop} size="sm" variant="quiet">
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
								onClick={() => scans.add(unscanned, engine)}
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
						failures={scans.failures}
						onAddFiles={offer}
						onDelete={onDelete}
						onMove={move}
						onPlace={onPlace}
						onToggle={toggle}
						pages={pages}
						queued={scans.queued}
						running={scans.running}
						selected={selected}
					/>
					{current === undefined ? null : (
						<>
							<section className="flex min-w-0 flex-[3] flex-col border-r border-rule bg-surface">
								<PageText
									engine={engine}
									failure={
										scans.failures.get(current.page) ??
										refusal ??
										adding.failure ??
										failure
									}
									onChoose={(scanId) => onChoose(current.page, scanId)}
									onDeletePage={() => setDeletingPage(true)}
									onName={(label) => onName(current.page, label)}
									onScan={() => scans.add([current.page], engine)}
									page={current}
									place={place}
									scanning={
										scans.running.has(current.page) || scans.queued.has(current.page)
									}
								/>
							</section>
							<section className="flex min-w-0 flex-[2] flex-col bg-sunk">
								<PageImage
									documentId={document.id}
									filling={filling === current.page}
									onFill={(image) => onFill(current.page, image)}
									page={current}
									place={place}
								/>
							</section>
						</>
					)}
				</FrameBody>
			</FileDrop>
			<AddPagesDialog
				current={place}
				files={dropped}
				keys={pages.map((page) => page.page)}
				onAdd={(afterPage) => {
					if (dropped !== null) void adding.add(dropped, afterPage)
					setDropped(null)
				}}
				onCancel={() => setDropped(null)}
			/>
			{current === undefined ? null : (
				<Dialog
					actions={
						<>
							<Button onClick={() => setDeletingPage(false)} size="sm" variant="quiet">
								keep it
							</Button>
							<Button
								onClick={() => {
									setDeletingPage(false)
									onDeletePage(current.page)
								}}
								size="sm"
								variant="accent"
							>
								delete page
							</Button>
						</>
					}
					onClose={() => setDeletingPage(false)}
					open={deletingPage}
					title={`Delete page ${place}?`}
				>
					<p className="text-13 text-muted">
						This takes the page out of “{document.title}” and deletes its image
						{current.scans.length === 0
							? ''
							: ` and ${current.scans.length === 1 ? 'its scan' : `its ${current.scans.length} scans`}`}
						. The other pages stay, in the same order.
					</p>
				</Dialog>
			)}
		</>
	)
}

type PageMarks = ScanState & { selected: ReadonlySet<number> }

/** How a page's dot reads in the page list and the reading view, one entry
 * per state. */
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

/** The page list. Rows reorder by dragging their grip, or by focusing the grip
 * and using Space and the arrow keys. */
function PageRail({
	pages,
	current,
	adding,
	onPlace,
	onMove,
	onToggle,
	onAddFiles,
	onDelete,
	...marks
}: PageMarks & {
	pages: readonly DocumentPage[]
	current: number
	adding: PageAdding['progress']
	onPlace: (place: number) => void
	onMove: (key: number, afterPage: number | null, order: number[]) => void
	onToggle: (key: number) => void
	onAddFiles: (files: File[]) => void
	onDelete: () => void
}) {
	const keys = pages.map((page) => page.page)
	const sensors = useSensors(
		// A short travel before a drag starts, so a click on a row still selects it.
		useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
		useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
	)

	const dropped = ({ active, over }: DragEndEvent) => {
		if (over === null || active.id === over.id) return
		const key = Number(active.id)
		const order = arrayMove(keys, keys.indexOf(key), keys.indexOf(Number(over.id)))
		const at = order.indexOf(key)
		onMove(key, at === 0 ? null : order[at - 1], order)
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
							// Primitives only, so the React Compiler can skip a row whose
							// state did not change when one scan in a long batch lands.
							<PageRow
								current={at + 1 === current}
								hasImage={page.hasImage}
								key={page.page}
								label={page.label}
								onPlace={onPlace}
								onToggle={onToggle}
								pageKey={page.page}
								place={at + 1}
								selected={marks.selected.has(page.page)}
								state={pageState(page, marks)}
							/>
						))}
					</ol>
				</SortableContext>
			</DndContext>
			<div className="flex shrink-0 flex-col items-start gap-1 border-t border-rule p-2">
				{adding === null ? (
					<FilePick
						accept={imageExtensions}
						className="block cursor-pointer rounded px-1 py-0.5 text-12 text-muted hover:text-ink"
						multiple
						onFiles={onAddFiles}
					>
						+ add pages
					</FilePick>
				) : (
					<p className="px-1 text-12 text-muted">
						Adding page {adding.done} of {adding.total}…
					</p>
				)}
				<button
					className="rounded px-1 py-0.5 text-12 text-muted hover:text-accent-ink"
					onClick={onDelete}
					type="button"
				>
					delete document
				</button>
			</div>
		</nav>
	)
}

function PageRow({
	pageKey,
	place,
	label,
	current,
	hasImage,
	selected,
	state,
	onPlace,
	onToggle,
}: {
	pageKey: number
	place: number
	label: string | null
	current: boolean
	hasImage: boolean
	selected: boolean
	state: PageStateName
	onPlace: (place: number) => void
	onToggle: (key: number) => void
}) {
	const sortable = useSortable({ id: pageKey })
	const row = useRef<HTMLLIElement | null>(null)

	useEffect(() => {
		if (current) row.current?.scrollIntoView({ block: 'nearest' })
	}, [current])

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
				checked={selected}
				className="accent-green"
				disabled={!hasImage}
				onChange={() => onToggle(pageKey)}
				type="checkbox"
			/>
			<button
				className="flex flex-1 items-center justify-between text-left text-13 text-ink"
				onClick={() => onPlace(place)}
				type="button"
			>
				<span className="truncate">{pageMarker(place, label)}</span>
				<PageState state={state} />
			</button>
		</li>
	)
}

export function PageState({ state }: { state: PageStateName }) {
	const { label, dot } = pageStates[state]

	return (
		<span aria-label={label} className={cx('size-2 rounded-full', dot)} title={label} />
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
					<FilePick
						accept={imageExtensions}
						className="cursor-pointer text-ink underline decoration-edge underline-offset-[3px] hover:decoration-ink/40"
						onFiles={([image]) => onFill(image)}
					>
						Choose an image for page {place}
					</FilePick>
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
	onDeletePage,
	onName,
}: {
	page: DocumentPage
	place: number
	engine: ScanEngine
	scanning: boolean
	failure: string | null
	onScan: () => void
	onChoose: (scanId: string) => void
	onDeletePage: () => void
	onName: (label: string) => void
}) {
	const shown = shownScan(page)
	const [naming, setNaming] = useState(false)

	return (
		<>
			<div className="flex shrink-0 flex-col gap-2 border-b border-rule px-4 py-2">
				<div className="flex items-center gap-2">
					{naming ? (
						<RenameField
							allowEmpty
							className="w-60"
							label={`Name for page ${place}`}
							onDone={(label) => {
								setNaming(false)
								if (label !== null) onName(label)
							}}
							title={page.label ?? ''}
						/>
					) : (
						<span className="flex min-w-0 items-center gap-1.5 text-13 font-medium text-ink">
							<span className="truncate">
								Page {place}
								{page.label === null ? null : (
									<span className="font-normal text-muted"> · {page.label}</span>
								)}
							</span>
							<RenameButton
								onClick={() => setNaming(true)}
								title={page.label === null ? `page ${place}` : page.label}
							/>
						</span>
					)}
					<Button className="ml-auto" onClick={onDeletePage} size="sm" variant="quiet">
						delete page
					</Button>
					<Button disabled={!page.hasImage || scanning} onClick={onScan} size="sm">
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
						{shown.text === '' ? (
							<EmptyScan scan={shown} />
						) : (
							<p className="font-serif text-15 leading-relaxed whitespace-pre-wrap text-ink">
								{shown.text}
							</p>
						)}
						<ScanMeta scan={shown} />
					</>
				)}
			</div>
		</>
	)
}

/** Says why a scan came back with no text, from what the model reported. */
export function EmptyScan({ scan }: { scan: DocumentScan }) {
	const outOfRoom = scan.finishReason === 'length'

	return (
		<Notice>
			{outOfRoom
				? `${ENGINES[scan.engine].label} ran out of room before it wrote any text, after ${(scan.outputTokens ?? 0).toLocaleString('en-GB')} tokens. Scan again, or try another model.`
				: `${ENGINES[scan.engine].label} found no text on this page. If the page has text, a sharper or larger image may help, or another model may read it.`}
		</Notice>
	)
}

function ScanMeta({ scan }: { scan: DocumentScan }) {
	if (scan.inputTokens === null || scan.outputTokens === null) {
		return (
			<p className="label-meta">{ENGINES[scan.engine].label} reported no token counts</p>
		)
	}
	const usd = scanCost(scan.engine, scan.inputTokens, scan.outputTokens)

	return (
		<p className="label-meta">
			{ENGINES[scan.engine].label} · {scan.inputTokens.toLocaleString('en-GB')} tokens in
			· {scan.outputTokens.toLocaleString('en-GB')} out
			{scan.reasoningTokens
				? ` (${scan.reasoningTokens.toLocaleString('en-GB')} reasoning)`
				: ''}
			{scan.finishReason === null || scan.finishReason === 'stop'
				? ''
				: ` · stopped: ${scan.finishReason}`}
			· ${usd.toFixed(4)}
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
