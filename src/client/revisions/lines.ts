import { type BlockJson, blockText } from '../../shared/draft'
import { type WordRun, wordRuns } from '../../shared/version'

/**
 * A changed Block's word runs, split into the lines the Block is drawn in — one
 * for a paragraph or a heading, one per item for a list, one per paragraph for
 * a blockquote.
 *
 * The runs are compared over the lines joined by a line break, rather than over
 * `blockText`, because `blockText` joins a list's items with nothing between
 * them, so the last word of one item and the first of the next read as one word.
 */

type Node = { type?: string; text?: unknown; content?: unknown }

function children(node: Node): Node[] {
	return Array.isArray(node.content) ? (node.content as Node[]) : []
}

/** A node that holds text directly is one line; a node that holds other Blocks
 * is the lines of its children. A node with neither, a section break, has none. */
export function blockLines(json: BlockJson): string[] {
	const node = json as Node
	const inside = children(node)

	if (inside.length === 0) return typeof node.text === 'string' ? [node.text] : []
	if (
		inside.some((child) => typeof child.text === 'string' || child.type === 'hardBreak')
	) {
		return [blockText(json)]
	}

	return inside.flatMap((child) => blockLines(child as BlockJson))
}

/** The word runs between two Blocks, one array of runs per drawn line. */
export function lineRuns(before: BlockJson, after: BlockJson): WordRun[][] {
	const runs = wordRuns(blockLines(before).join('\n'), blockLines(after).join('\n'))
	const lines: WordRun[][] = [[]]

	for (const run of runs) {
		run.text.split('\n').forEach((piece, index) => {
			if (index > 0) lines.push([])
			if (piece !== '') lines[lines.length - 1].push({ kind: run.kind, text: piece })
		})
	}

	return lines
}

/** The share of a changed Block's letters that both sides keep, from 0 for a
 * Block rewritten from scratch to 1 for one that only moved a comma. Kept
 * letters count once on each side, and spaces do not count. */
export function keptShare(lines: WordRun[][]): number {
	let kept = 0
	let changed = 0
	for (const run of lines.flat()) {
		const letters = run.text.replace(/\s/g, '').length
		if (run.kind === 'same') kept += 2 * letters
		else changed += letters
	}
	return kept + changed === 0 ? 1 : kept / (kept + changed)
}
