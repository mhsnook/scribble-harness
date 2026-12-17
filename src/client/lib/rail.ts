/**
 * The open items after one is toggled on a rail, kept in the rail's own order.
 * The last one open stays open, because a screen with nothing open is a screen
 * with nothing on it.
 */
export function toggleOnRail<Item>(
	rail: readonly Item[],
	open: readonly Item[],
	item: Item,
): Item[] {
	if (open.includes(item)) {
		return open.length === 1 ? [...open] : open.filter((one) => one !== item)
	}

	return rail.filter((one) => one === item || open.includes(one))
}
