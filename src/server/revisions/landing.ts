import type { BlockRow } from '../../shared/draft'
import { mergeSnapshots, type Picks, sameJson, type Snapshot } from '../../shared/version'

/**
 * How an Accepted merge lands in the `block` table — `docs/revisions.md`,
 * "Accepting", step 4. The merge was built from a Draft that the writer may have
 * typed into since, so it lands as a second three-way merge rather than replacing
 * the Draft.
 */

/**
 * The Draft once `merge` lands on `live`. `base` is the Draft the merge commit was
 * built from. A Block that both the writer and the merge changed keeps the writer's
 * text, because that typing is newer and the merged text stays in the merge Version.
 */
export function landedDraft(base: Snapshot, live: Snapshot, merge: Snapshot): Snapshot {
	const input = { base, draft: live, revision: merge }
	const picks: Picks = Object.fromEntries(
		mergeSnapshots(input).conflicts.map((conflict) => [conflict.blockId, 'draft']),
	)
	const landed = mergeSnapshots(input, picks)
	if (!landed.ok) throw new Error('The Draft kept a Conflict after every pick.')

	return landed.snapshot
}

export type DraftDelta = { upserts: BlockRow[]; removed: string[] }

/**
 * The writes that turn the `block` rows `live` into `target`. A row whose content
 * and place are unchanged is left alone. The longest run of kept Blocks still in
 * their old order keeps its ords, so that an open Draft Panel, which saves a Block
 * under the `ord` it last read, still saves it into its place. Every other Block
 * takes an `ord` between its neighbours'.
 */
export function draftDelta(live: readonly BlockRow[], target: Snapshot): DraftDelta {
	const held = new Map(live.map((row) => [row.id, row]))
	const stays = longestKeptRun(target.order, held)
	const rows: BlockRow[] = []
	let lastOrd = 0

	target.order.forEach((id, index) => {
		let ord = stays.has(id) ? held.get(id)!.ord : null

		if (ord === null) {
			const nextId = target.order.slice(index + 1).find((later) => stays.has(later))
			ord = nextId === undefined ? lastOrd + 1 : (lastOrd + held.get(nextId)!.ord) / 2
		}

		rows.push({ id, ord, json: target.blocks[id]! })
		lastOrd = ord
	})

	// Midpoints stop separating after about 52 splits of one gap, and two equal ords
	// sort arbitrarily, so the whole table is renumbered then.
	const collapsed = rows.some(
		(row, index) => index > 0 && row.ord <= rows[index - 1]!.ord,
	)
	const placed = collapsed ? rows.map((row, index) => ({ ...row, ord: index + 1 })) : rows

	return {
		upserts: placed.filter((row) => {
			const was = held.get(row.id)
			return was === undefined || was.ord !== row.ord || !sameJson(was.json, row.json)
		}),
		removed: live.map((row) => row.id).filter((id) => !Object.hasOwn(target.blocks, id)),
	}
}

/**
 * The ids of the longest run of `order` whose held ords increase, so that moving one
 * Block renumbers that Block and not the ones it passed. Only positive ords count,
 * because a renumbered Block takes an ord above 0.
 */
function longestKeptRun(
	order: readonly string[],
	held: ReadonlyMap<string, BlockRow>,
): Set<string> {
	const kept = order.filter((id) => (held.get(id)?.ord ?? 0) > 0)
	const ordOf = (id: string) => held.get(id)!.ord
	// `length[i]` is the longest run ending at `kept[i]`, and `previous[i]` the index
	// before it in that run.
	const length: number[] = []
	const previous: number[] = []
	let best = -1

	kept.forEach((id, i) => {
		length[i] = 1
		previous[i] = -1
		for (let j = 0; j < i; j++) {
			if (ordOf(kept[j]!) < ordOf(id) && length[j]! + 1 > length[i]!) {
				length[i] = length[j]! + 1
				previous[i] = j
			}
		}
		if (best === -1 || length[i]! > length[best]!) best = i
	})

	const run = new Set<string>()
	for (let i = best; i !== -1; i = previous[i]!) run.add(kept[i]!)
	return run
}
