import type { RedlineEntry } from '../../shared/version'

/**
 * Folding a Redline's long stretches of unchanged Blocks to one line, so the
 * reader sees the changes with a paragraph of context either side of each.
 */

export type RedlineItem =
	| { kind: 'entry'; entry: RedlineEntry }
	/** `id` is the first folded Block's, so a fold keeps its key as it opens. */
	| { kind: 'fold'; id: string; entries: RedlineEntry[] }

export type FoldOptions = {
	/** Blocks that never fold, such as the ones a Comment names. */
	keep?: ReadonlySet<string>
	/** Unchanged Blocks kept open next to each change. */
	context?: number
	/** The fewest Blocks worth folding. A shorter stretch reads faster than its
	 * fold line does. */
	shortest?: number
}

/** Whether an entry can fold: unchanged, in place, and not kept open. */
function quiet(entry: RedlineEntry, keep: ReadonlySet<string>): boolean {
	return entry.kind === 'unchanged' && !entry.moved && !keep.has(entry.blockId)
}

export function foldUnchanged(
	entries: readonly RedlineEntry[],
	{ keep = new Set(), context = 1, shortest = 3 }: FoldOptions = {},
): RedlineItem[] {
	const items: RedlineItem[] = []
	let index = 0

	while (index < entries.length) {
		if (!quiet(entries[index], keep)) {
			items.push({ kind: 'entry', entry: entries[index] })
			index += 1
			continue
		}

		let end = index
		while (end < entries.length && quiet(entries[end], keep)) end += 1

		// Context sits only where a change is next to the stretch, so a stretch at
		// the top or the foot of the piece folds right up to the edge.
		const lead = index === 0 ? 0 : context
		const tail = end === entries.length ? 0 : context
		const stretch = entries.slice(index, end)
		const folded = stretch.slice(lead, stretch.length - tail)

		if (folded.length < shortest) {
			for (const entry of stretch) items.push({ kind: 'entry', entry })
		} else {
			for (const entry of stretch.slice(0, lead)) items.push({ kind: 'entry', entry })
			items.push({ kind: 'fold', id: folded[0].blockId, entries: folded })
			for (const entry of stretch.slice(stretch.length - tail)) {
				items.push({ kind: 'entry', entry })
			}
		}

		index = end
	}

	return items
}

/** "12 unchanged paragraphs", or "1 unchanged paragraph". */
export function foldLabel(count: number): string {
	return `${count} unchanged ${count === 1 ? 'paragraph' : 'paragraphs'}`
}
