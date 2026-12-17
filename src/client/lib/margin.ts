import { useLayoutEffect, useRef, useState } from 'react'

/**
 * Placing cards in a margin beside the Blocks they are about — `docs/reviews.md`,
 * "Accepted Notes are drawn beside the prose". The Draft's Notes and a Redline's
 * Comments both stack this way. `useMarginTops` measures the DOM and hands the
 * numbers to the functions above it, so the arithmetic runs in a test.
 */

/** Between two cards that would otherwise overlap. */
export const MARGIN_GAP = 8

/** One card and the Blocks it names, in any order. */
export type MarginCard = { id: string; blockIds: readonly string[] }

/** The top of a card's first named Block, or null when no named Block is drawn. */
export function wantedTop(
	blockIds: readonly string[],
	blockTops: ReadonlyMap<string, number>,
): number | null {
	const found = blockIds
		.map((id) => blockTops.get(id))
		.filter((top): top is number => top !== undefined)

	return found.length === 0 ? null : Math.min(...found)
}

/**
 * Where each card goes: level with its first Block, pushed down past the card
 * above it rather than drawn over it. A card whose Blocks are all gone gets no
 * place.
 *
 * Read in document order rather than in the order the cards arrive, so the
 * push-down is always downwards. Two cards on one Block keep their arriving
 * order, top to bottom, because the sort is stable.
 */
export function stackCards(
	cards: readonly MarginCard[],
	blockTops: ReadonlyMap<string, number>,
	heightOf: (id: string) => number,
	gap: number = MARGIN_GAP,
): Map<string, number> {
	const placed = cards
		.map((card) => ({ id: card.id, top: wantedTop(card.blockIds, blockTops) }))
		.filter((one): one is { id: string; top: number } => one.top !== null)
		.sort((a, b) => a.top - b.top)

	const tops = new Map<string, number>()
	let floor = 0

	for (const { id, top } of placed) {
		const put = Math.max(top, floor)
		tops.set(id, put)
		floor = put + heightOf(id) + gap
	}

	return tops
}

/** Whether two placements put every card in the same spot, so a re-measure that
 * moved nothing keeps the held map and renders nothing. */
export function samePlaces(
	held: ReadonlyMap<string, number>,
	next: ReadonlyMap<string, number>,
): boolean {
	if (held.size !== next.size) return false

	for (const [id, top] of next) if (held.get(id) !== top) return false

	return true
}

/** The cards that name at least one Block the prose holds. A card whose Blocks
 * are all gone has no place to stand level with, so it is left out of the
 * margin rather than drawn where no paragraph is. */
export function placeableCards<Card extends MarginCard>(
	cards: readonly Card[],
	blockIds: ReadonlySet<string>,
): Card[] {
	return cards.filter((card) => card.blockIds.some((id) => blockIds.has(id)))
}

/** Something that says when its content changed, such as a tiptap editor. */
export type UpdateSource = {
	on: (event: 'update', run: () => void) => unknown
	off: (event: 'update', run: () => void) => unknown
}

/**
 * Where each card sits beside `surface`, re-measured when the surface or any
 * card changes size, and on each `update` from `updates`. `blockAttr` names the
 * attribute that holds a top-level Block's id. Hand each card's element to
 * `hold`, so its height is measured and watched.
 */
export function useMarginTops({
	surface,
	cards,
	blockAttr,
	updates = null,
}: {
	surface: HTMLElement | null
	cards: readonly MarginCard[]
	blockAttr: string
	updates?: UpdateSource | null
}) {
	const held = useRef(new Map<string, HTMLElement>())
	const watcher = useRef<ResizeObserver | null>(null)
	const [tops, setTops] = useState<ReadonlyMap<string, number>>(new Map())
	// Keyed on what places a card, because the cards themselves are rebuilt on
	// every render and the observer would be torn down with them.
	const placing = JSON.stringify(cards.map((card) => [card.id, card.blockIds]))

	// Uses `useLayoutEffect`, because the cards are positioned from what was
	// just drawn and an ordinary effect would let the browser paint them
	// stacked at zero first.
	useLayoutEffect(() => {
		if (surface === null) return

		const place = () => {
			// Measured out here rather than inside the updater, because reading the
			// DOM is not a pure computation and React runs an updater twice under
			// StrictMode.
			const named = new Set(cards.flatMap((card) => card.blockIds))
			const next = stackCards(
				cards,
				blockTops(surface, blockAttr, named),
				(id) => held.current.get(id)?.offsetHeight ?? 0,
			)
			setTops((last) => (samePlaces(last, next) ? last : next))
		}

		// One measure per frame however many changes land in it. Each one forces
		// the browser to lay the whole document out before it can answer, so on
		// the keystroke path coalescing is the point.
		let frame = 0
		const schedule = () => {
			if (frame !== 0) return
			frame = requestAnimationFrame(() => {
				frame = 0
				place()
			})
		}

		// One observer for the surface and every card, so a card growing
		// re-stacks the ones below it.
		const watch =
			typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule)
		watcher.current = watch
		watch?.observe(surface)
		for (const card of held.current.values()) watch?.observe(card)
		updates?.on('update', schedule)

		place()

		return () => {
			updates?.off('update', schedule)
			watch?.disconnect()
			watcher.current = null
			if (frame !== 0) cancelAnimationFrame(frame)
		}
		// `cards` is read through `placing`, which changes whenever a card's place
		// could.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [surface, placing, blockAttr, updates])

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

/**
 * The top of each Block a card names, relative to the surface.
 *
 * `:scope >` is load-bearing. `UniqueID` mints an id for every node type that
 * *can* be a top-level child, so a bare `[data-block-id]` also matches a
 * paragraph nested in a list item, and a card measured against that one sits
 * at the wrong height inside a long list. Issues #54 and #81.
 *
 * Only the named Blocks are measured, because each `getBoundingClientRect`
 * makes the browser lay the document out, and measuring every Block to place
 * three cards would scale with the length of the piece.
 */
function blockTops(
	surface: HTMLElement,
	blockAttr: string,
	named: ReadonlySet<string>,
): Map<string, number> {
	const tops = new Map<string, number>()
	if (named.size === 0) return tops

	const origin = surface.getBoundingClientRect().top

	for (const block of surface.querySelectorAll<HTMLElement>(`:scope > [${blockAttr}]`)) {
		const id = block.getAttribute(blockAttr)
		if (id !== null && named.has(id)) {
			tops.set(id, block.getBoundingClientRect().top - origin)
		}
	}

	return tops
}
