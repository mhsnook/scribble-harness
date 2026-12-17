import { type BlockRow, placeOrds } from '../../shared/draft'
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
 * and place are unchanged is left alone, and `placeOrds` keeps the ords of the Blocks
 * that did not move, so that an open Draft Panel, which saves a Block under the `ord`
 * it last read, still saves it into its place.
 */
export function draftDelta(live: readonly BlockRow[], target: Snapshot): DraftDelta {
	const held = new Map(live.map((row) => [row.id, row]))
	const ords = placeOrds(target.order, new Map(live.map((row) => [row.id, row.ord])))

	return {
		upserts: target.order
			.map((id, index): BlockRow => ({ id, ord: ords[index]!, json: target.blocks[id]! }))
			.filter((row) => {
				const was = held.get(row.id)
				return was === undefined || was.ord !== row.ord || !sameJson(was.json, row.json)
			}),
		removed: live.map((row) => row.id).filter((id) => !Object.hasOwn(target.blocks, id)),
	}
}
