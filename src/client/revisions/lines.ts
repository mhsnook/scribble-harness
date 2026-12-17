import type { WordRun } from '../../shared/version'

/**
 * A changed Block's word runs, split at the line breaks the shared Redline keeps
 * between a list's items, so each line is drawn as one item or one paragraph.
 */
export function splitLines(runs: readonly WordRun[]): WordRun[][] {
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
export function keptShare(runs: readonly WordRun[]): number {
	let kept = 0
	let changed = 0
	for (const run of runs) {
		const letters = run.text.replace(/\s/g, '').length
		if (run.kind === 'same') kept += 2 * letters
		else changed += letters
	}
	return kept + changed === 0 ? 1 : kept / (kept + changed)
}
