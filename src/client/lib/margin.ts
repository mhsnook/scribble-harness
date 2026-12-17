/**
 * Placing cards in a margin beside the Blocks they are about — `docs/reviews.md`,
 * "Accepted Notes are drawn beside the prose". The Draft's Notes and a Redline's
 * Comments both stack this way. The DOM is measured by the caller, so the
 * arithmetic here runs in a test.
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
