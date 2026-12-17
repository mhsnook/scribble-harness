import { z } from 'zod'

import type { BlockJson } from '../draft'
import { canonicalJson, own, type Snapshot } from './snapshot'

/** Accepting's three-way merge — `docs/revisions.md`, "Accepting". */

/** The two sides of a Conflict, in the writer's words. */
export const sides = ['draft', 'revision'] as const
export type Side = (typeof sides)[number]

/** The side the person Accepting picked for each Conflict, by Block id. */
export const picksSchema = z.record(z.string().min(1), z.enum(sides))
export type Picks = z.infer<typeof picksSchema>

/**
 * One Block the Draft and the Revision both changed, in different ways, since the
 * Revision started. A side that removed the Block holds null.
 */
export type Conflict = {
	blockId: string
	kind: 'changed-on-both' | 'removed-in-draft' | 'removed-in-revision'
	/** Null when both sides added a Block under one id. */
	base: BlockJson | null
	draft: BlockJson | null
	revision: BlockJson | null
	/** The side the picks named for this Block, or null while it has none. */
	pick: Side | null
}

export type MergeResult =
	| { ok: true; snapshot: Snapshot; conflicts: Conflict[] }
	| { ok: false; conflicts: Conflict[] }

/** The three snapshots a merge reads. */
export type MergeInput = {
	/** The Version the Revision started from. */
	base: Snapshot
	/** The Draft now. */
	draft: Snapshot
	/** The Revision's newest Version. */
	revision: Snapshot
}

/**
 * Merge a Revision into the Draft, Block by Block.
 *
 * A Block changed on one side takes that side, and one changed the same way on both
 * takes either. A Block changed differently on both sides, or changed on one and removed
 * on the other, is a Conflict, and takes the side `picks` names for it. The result is
 * `ok: false` with every Conflict while any Conflict has no pick; `conflicts` carries
 * every Conflict either way, each with the pick applied.
 *
 * The order starts from the side that reordered the Blocks they share with the base,
 * or from the Draft when neither or both did. A Block the other side holds and the start
 * does not lands after the nearest Block before it, in that side's order, that the
 * merged order already holds.
 *
 * Known limit: when both sides reorder the shared Blocks differently, the merge keeps
 * the Draft's order and drops the Revision's reordering without a Conflict.
 *
 * The References are the Draft's, because a Revision cannot change a Reference.
 */
export function mergeSnapshots(input: MergeInput, picks: Picks = {}): MergeResult {
	const { base, draft, revision } = input
	const blocks: Record<string, BlockJson> = {}
	const conflicts: Conflict[] = []

	for (const blockId of everyBlockId(input)) {
		const was = own(base.blocks, blockId)
		const ours = own(draft.blocks, blockId)
		const theirs = own(revision.blocks, blockId)

		// Each side's Block is made canonical once, and an absent Block stays
		// undefined, so two absent sides compare equal.
		const wasText = canonicalOrAbsent(was)
		const oursText = canonicalOrAbsent(ours)
		const theirsText = canonicalOrAbsent(theirs)

		let kept: BlockJson | undefined
		if (oursText === theirsText || theirsText === wasText) kept = ours
		else if (oursText === wasText) kept = theirs
		else {
			const pick = own(picks, blockId) ?? null
			conflicts.push({
				blockId,
				kind:
					ours === undefined
						? 'removed-in-draft'
						: theirs === undefined
							? 'removed-in-revision'
							: 'changed-on-both',
				base: was ?? null,
				draft: ours ?? null,
				revision: theirs ?? null,
				pick,
			})
			kept = pick === 'revision' ? theirs : ours
		}

		if (kept !== undefined) blocks[blockId] = kept
	}

	if (conflicts.some((conflict) => conflict.pick === null))
		return { ok: false, conflicts }

	const order = mergeOrder(input, blocks)

	return {
		ok: true,
		snapshot: {
			order,
			blocks: Object.fromEntries(order.map((id) => [id, blocks[id]])),
			references: draft.references,
		},
		conflicts,
	}
}

function canonicalOrAbsent(json: BlockJson | undefined): string | undefined {
	return json === undefined ? undefined : canonicalJson(json)
}

/** Every Block id any side holds, the Draft's first, so the Conflicts come out in a
 * fixed order. */
function everyBlockId({ base, draft, revision }: MergeInput): string[] {
	return [...new Set([...draft.order, ...revision.order, ...base.order])]
}

function mergeOrder(
	{ base, draft, revision }: MergeInput,
	kept: Record<string, BlockJson>,
): string[] {
	const revisionLeads = reordered(base, revision) && !reordered(base, draft)
	const [start, other] = revisionLeads ? [revision, draft] : [draft, revision]

	const order = start.order.filter((id) => Object.hasOwn(kept, id))
	const held = new Set(order)

	let after: string | null = null
	for (const id of other.order) {
		if (!Object.hasOwn(kept, id)) continue

		if (!held.has(id)) {
			order.splice(after === null ? 0 : order.indexOf(after) + 1, 0, id)
			held.add(id)
		}
		after = id
	}

	return order
}

/** Whether `side` holds the Blocks it shares with `base` in a different order. */
function reordered(base: Snapshot, side: Snapshot): boolean {
	const baseShared = base.order.filter((id) => Object.hasOwn(side.blocks, id))
	const sideShared = side.order.filter((id) => Object.hasOwn(base.blocks, id))

	return baseShared.some((id, index) => sideShared[index] !== id)
}
