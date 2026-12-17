import { diffArrays, diffWordsWithSpace } from 'diff'

import { type BlockJson, lineText } from '../draft'
import type { Reference } from '../plan/schema'
import { own, sameJson, type Snapshot } from './snapshot'

/** A Redline — `docs/revisions.md`, "The Redline". */

/** One stretch of a changed Block's text, as `lineText` reads it, so a run may hold
 * the line break between two list items. The `same` and `removed` runs join back
 * into the text before, and the `same` and `added` runs into the text after. */
export type WordRun = { kind: 'same' | 'added' | 'removed'; text: string }

/**
 * One Block's line in a Redline. `moved` says the Block sits elsewhere relative to the
 * Blocks around it, so a Block that only moved reads as `unchanged` with `moved` set.
 */
export type RedlineEntry =
	| { kind: 'unchanged'; blockId: string; json: BlockJson; moved: boolean }
	| { kind: 'added'; blockId: string; json: BlockJson }
	| { kind: 'removed'; blockId: string; json: BlockJson }
	| {
			kind: 'changed'
			blockId: string
			before: BlockJson
			after: BlockJson
			runs: WordRun[]
			/** The JSON differs and the text does not, as when a word turns bold. */
			formattingOnly: boolean
			moved: boolean
	  }

export type ReferenceChanges = {
	added: Reference[]
	removed: Reference[]
	changed: { before: Reference; after: Reference }[]
}

export type Redline = {
	/** One entry per Block, in the reading order of `after`, with each removed Block
	 * placed after the nearest earlier Block that survives. */
	entries: RedlineEntry[]
	references: ReferenceChanges
}

/** What `after` changes against `before`. */
export function redline(before: Snapshot, after: Snapshot): Redline {
	const moved = movedBlocks(before, after)
	const removedAfter = removedPlacement(before, after)

	const entries: RedlineEntry[] = [...(removedAfter.get(null) ?? [])]

	for (const blockId of after.order) {
		entries.push(
			blockEntry(blockId, own(before.blocks, blockId), after.blocks[blockId], moved),
		)
		entries.push(...(removedAfter.get(blockId) ?? []))
	}

	return { entries, references: referenceChanges(before.references, after.references) }
}

/** The word runs between two texts. */
export function wordRuns(before: string, after: string): WordRun[] {
	return diffWordsWithSpace(before, after).map((change) => ({
		kind: change.added ? 'added' : change.removed ? 'removed' : 'same',
		text: change.value,
	}))
}

function blockEntry(
	blockId: string,
	before: BlockJson | undefined,
	after: BlockJson,
	moved: ReadonlySet<string>,
): RedlineEntry {
	if (before === undefined) return { kind: 'added', blockId, json: after }

	const isMoved = moved.has(blockId)
	if (sameJson(before, after)) {
		return { kind: 'unchanged', blockId, json: after, moved: isMoved }
	}

	// Compared line by line, so that a list's items stay apart as words.
	const beforeText = lineText(before)
	const afterText = lineText(after)
	const runs = wordRuns(beforeText, afterText)

	return {
		kind: 'changed',
		blockId,
		before,
		after,
		runs,
		formattingOnly: beforeText === afterText || onlyBreaksMoved(runs),
		moved: isMoved,
	}
}

/**
 * Whether the runs change nothing but spacing, with a line break among it. A
 * hard break added or taken out is counted as formatting, because a Redline
 * draws each line apart and so has no word to mark it on. A space alone is not,
 * so splitting one word into two still reads as a change.
 */
function onlyBreaksMoved(runs: readonly WordRun[]): boolean {
	const changed = runs.filter((run) => run.kind !== 'same')

	return (
		changed.every((run) => run.text.trim() === '') &&
		changed.some((run) => run.text.includes('\n'))
	)
}

/**
 * The Blocks on both sides whose place among the others changed. The Blocks kept in
 * place are the longest run common to both orders, so moving one paragraph marks that
 * paragraph and not the ones it passed. When two Blocks swap, either may be the one
 * marked.
 */
function movedBlocks(before: Snapshot, after: Snapshot): Set<string> {
	const beforeKept = before.order.filter((id) => Object.hasOwn(after.blocks, id))
	const afterKept = after.order.filter((id) => Object.hasOwn(before.blocks, id))
	const moved = new Set<string>()

	for (const change of diffArrays(beforeKept, afterKept)) {
		if (change.added) for (const id of change.value) moved.add(id)
	}

	return moved
}

/** Each removed Block's entry, keyed by the surviving Block it follows, or by null
 * when no earlier Block survives. */
function removedPlacement(
	before: Snapshot,
	after: Snapshot,
): Map<string | null, RedlineEntry[]> {
	const placement = new Map<string | null, RedlineEntry[]>()
	let survivor: string | null = null

	for (const blockId of before.order) {
		if (Object.hasOwn(after.blocks, blockId)) {
			survivor = blockId
			continue
		}

		const entries = placement.get(survivor) ?? []
		entries.push({ kind: 'removed', blockId, json: before.blocks[blockId] })
		placement.set(survivor, entries)
	}

	return placement
}

function referenceChanges(
	before: Record<string, Reference>,
	after: Record<string, Reference>,
): ReferenceChanges {
	const changes: ReferenceChanges = { added: [], removed: [], changed: [] }
	const ids = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()

	for (const id of ids) {
		const was = own(before, id)
		const now = own(after, id)

		if (was === undefined) changes.added.push(now as Reference)
		else if (now === undefined) changes.removed.push(was)
		else if (!sameJson(was, now)) changes.changed.push({ before: was, after: now })
	}

	return changes
}
