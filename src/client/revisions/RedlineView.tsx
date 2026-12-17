import { BookMarked, MessageSquarePlus } from 'lucide-react'
import { type ReactNode, type RefObject, useLayoutEffect, useRef, useState } from 'react'

import type { Redline, RedlineEntry } from '../../shared/version'
import { EmptySlot } from '../components/Field'
import { cx } from '../lib/cx'
import { placeableCards, samePlaces, stackCards } from '../lib/margin'
import { BlockView, ChangedBlockView } from './BlockView'
import { foldLabel, foldUnchanged, type RedlineItem } from './fold'

/**
 * A Redline, one entry per Block in reading order, set in the Draft's own
 * typography. Long stretches of unchanged Blocks fold to one line that opens.
 *
 * With `cards`, a margin beside the prose holds them level with the first Block
 * each names, placed by measuring as the Draft's margin Notes are.
 */

/** A card for the margin, and the Blocks it is about. */
export type MarginItem = { id: string; blockIds: readonly string[]; card: ReactNode }

export interface RedlineViewProps {
	redline: Redline
	/** "¶3", for the controls' accessible names. */
	place: (blockId: string) => string
	/** Called with the Block to comment on. Omit to offer no Comments. */
	onComment?: (blockId: string) => void
	onAskSource?: (blockId: string) => void
	/** A short label for an entry, beyond what the Redline itself says, such as
	 * a Conflict nobody has picked a side for yet. */
	flag?: (blockId: string) => string | null
	cards?: readonly MarginItem[]
	className?: string
}

const noCards: readonly MarginItem[] = []

export function RedlineView({
	redline,
	place,
	onComment,
	onAskSource,
	flag,
	cards: offered = noCards,
	className,
}: RedlineViewProps) {
	// A Comment whose paragraphs this Redline does not draw is read in the
	// conversation, where its place says the paragraph is gone.
	const cards = placeableCards(
		offered,
		new Set(redline.entries.map((entry) => entry.blockId)),
	)
	const [opened, setOpened] = useState<ReadonlySet<string>>(new Set())
	// A Block with a card or a label of its own stays open, so neither is folded
	// out of sight.
	const keep = new Set([
		...cards.flatMap((card) => card.blockIds),
		...redline.entries
			.filter((entry) => (flag?.(entry.blockId) ?? null) !== null)
			.map((entry) => entry.blockId),
	])
	const items = foldUnchanged(redline.entries, { keep })

	const prose = useRef<HTMLDivElement>(null)
	const placed = useMarginPlaces(prose, cards)

	if (redline.entries.length === 0) {
		return <EmptySlot className={className}>Neither side holds any paragraphs.</EmptySlot>
	}

	const changes = redline.entries.filter(
		(entry) => entry.kind !== 'unchanged' || entry.moved,
	).length

	return (
		<div className={cx('flex min-w-0 gap-5', className)}>
			<div ref={prose} className="prose-draft relative min-w-0 flex-1 pl-14 text-15">
				{changes === 0 ? (
					<p className="mb-4 font-sans text-12 text-faint">
						The two sides hold the same paragraphs.
					</p>
				) : null}
				{items.map((item) =>
					item.kind === 'fold' && !opened.has(item.id) ? (
						<FoldLine
							key={item.id}
							item={item}
							onOpen={() => setOpened((held) => new Set([...held, item.id]))}
						/>
					) : (
						(item.kind === 'fold' ? item.entries : [item.entry]).map((entry) => (
							<Entry
								key={entry.blockId}
								entry={entry}
								flag={flag?.(entry.blockId) ?? null}
								onAskSource={onAskSource}
								onComment={onComment}
								place={place(entry.blockId)}
							/>
						))
					),
				)}
			</div>

			{cards.length === 0 ? null : (
				<div
					aria-label="Comments beside the paragraphs"
					className="relative w-[15rem] shrink-0"
					role="region"
				>
					{cards.map((card) => (
						<div
							key={card.id}
							ref={(held) => placed.hold(card.id, held)}
							className={cx(
								'absolute inset-x-0',
								// Hidden until measured, because it would sit at the top of the
								// column, beside a paragraph it is not about.
								placed.tops.has(card.id) ? 'opacity-100' : 'opacity-0',
							)}
							style={{ top: placed.tops.get(card.id) ?? 0 }}
						>
							{card.card}
						</div>
					))}
				</div>
			)}
		</div>
	)
}

/**
 * Places the margin's cards, re-measuring when the prose or any card changes
 * size — a fold opening, a reply being typed, the Panel changing width.
 */
function useMarginPlaces(
	prose: RefObject<HTMLDivElement | null>,
	cards: readonly MarginItem[],
) {
	const held = useRef(new Map<string, HTMLElement>())
	const watcher = useRef<ResizeObserver | null>(null)
	const [tops, setTops] = useState<ReadonlyMap<string, number>>(new Map())

	useLayoutEffect(() => {
		const surface = prose.current
		if (surface === null) return

		const place = () => {
			const origin = surface.getBoundingClientRect().top
			const at = new Map<string, number>()
			for (const block of surface.querySelectorAll<HTMLElement>(
				':scope > [data-redline-block]',
			)) {
				const id = block.dataset.redlineBlock
				if (id !== undefined) at.set(id, block.getBoundingClientRect().top - origin)
			}

			const next = stackCards(cards, at, (id) => held.current.get(id)?.offsetHeight ?? 0)
			setTops((last) => (samePlaces(last, next) ? last : next))
		}

		let frame = 0
		// One observer for the prose and every card, so a card growing re-stacks
		// the ones below it.
		const watch =
			typeof ResizeObserver === 'undefined'
				? null
				: new ResizeObserver(() => {
						if (frame !== 0) return
						frame = requestAnimationFrame(() => {
							frame = 0
							place()
						})
					})
		watcher.current = watch
		watch?.observe(surface)
		for (const card of held.current.values()) watch?.observe(card)

		place()

		return () => {
			watch?.disconnect()
			watcher.current = null
			if (frame !== 0) cancelAnimationFrame(frame)
		}
	}, [prose, cards])

	return {
		tops,
		hold: (id: string, element: HTMLElement | null) => {
			const was = held.current.get(id)
			if (was !== undefined && was !== element) watcher.current?.unobserve(was)
			if (element === null) {
				held.current.delete(id)
				return
			}
			held.current.set(id, element)
			watcher.current?.observe(element)
		},
	}
}

function FoldLine({
	item,
	onOpen,
}: {
	item: Extract<RedlineItem, { kind: 'fold' }>
	onOpen: () => void
}) {
	return (
		<button
			aria-expanded={false}
			className="redline-block my-2 flex w-full items-center gap-2 rounded-md border border-dashed border-edge px-3 py-1.5 font-sans text-12 text-muted hover:border-ink/30 hover:text-ink"
			onClick={onOpen}
			type="button"
		>
			<span aria-hidden>⋯</span>
			{foldLabel(item.entries.length)}
		</button>
	)
}

/** What an entry says it is, beyond its words. A changed Block whose words show
 * the change needs no label. */
function entryLabels(entry: RedlineEntry): string[] {
	switch (entry.kind) {
		case 'added':
			return ['added']
		case 'removed':
			return ['removed']
		case 'unchanged':
			return entry.moved ? ['moved'] : []
		case 'changed':
			return [
				...(entry.moved ? ['moved'] : []),
				...(entry.formattingOnly ? ['formatting changed'] : []),
			]
	}
}

function Entry({
	entry,
	place,
	flag,
	onComment,
	onAskSource,
}: {
	entry: RedlineEntry
	place: string
	flag: string | null
	onComment?: (blockId: string) => void
	onAskSource?: (blockId: string) => void
}) {
	const labels = [...entryLabels(entry), ...(flag === null ? [] : [flag])]

	return (
		<div
			className={cx(
				'redline-block group relative',
				entry.kind === 'added' && '-ml-3 border-l-2 border-green pl-3',
				entry.kind === 'removed' && '-ml-3 border-l-2 border-edge pl-3',
				entry.kind === 'unchanged' && !entry.moved && 'text-ink/80',
			)}
			data-redline-block={entry.blockId}
		>
			{labels.length === 0 ? null : (
				<p className="label-meta mb-1">{labels.join(' · ')}</p>
			)}

			{entry.kind === 'changed' && !entry.formattingOnly ? (
				<ChangedBlockView after={entry.after} before={entry.before} runs={entry.runs} />
			) : entry.kind === 'removed' ? (
				// The strikethrough says "removed" to a reader who cannot tell the
				// colours apart.
				<div className="text-muted line-through decoration-muted [&>*]:mt-0">
					<BlockView json={entry.json} />
				</div>
			) : (
				<BlockView json={entry.kind === 'changed' ? entry.after : entry.json} />
			)}

			{onComment === undefined && onAskSource === undefined ? null : (
				<div className="absolute top-0 -left-14 flex gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
					{onComment === undefined ? null : (
						<GutterButton
							label={`Comment on ${place}`}
							onClick={() => onComment(entry.blockId)}
						>
							<MessageSquarePlus aria-hidden className="size-3.5" />
						</GutterButton>
					)}
					{onAskSource === undefined ? null : (
						<GutterButton
							label={`Ask for a source for ${place}`}
							onClick={() => onAskSource(entry.blockId)}
						>
							<BookMarked aria-hidden className="size-3.5" />
						</GutterButton>
					)}
				</div>
			)}
		</div>
	)
}

function GutterButton({
	label,
	onClick,
	children,
}: {
	label: string
	onClick: () => void
	children: ReactNode
}) {
	return (
		<button
			aria-label={label}
			className="grid size-6 place-items-center rounded-md text-muted no-underline hover:bg-hush hover:text-ink"
			onClick={onClick}
			title={label}
			type="button"
		>
			{children}
		</button>
	)
}
