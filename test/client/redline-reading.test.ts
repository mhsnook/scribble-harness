import { describe, expect, it } from 'vitest'

import { foldLabel, foldUnchanged } from '../../src/client/revisions/fold'
import { blockLines, keptShare, lineRuns } from '../../src/client/revisions/lines'
import type { BlockJson } from '../../src/shared/draft'
import type { RedlineEntry } from '../../src/shared/version'

/**
 * How the Redline screen reads a Redline: which unchanged stretches fold away,
 * and how a changed Block's words split into the lines it is drawn in.
 */

const paragraph = (text: string): BlockJson => ({
	type: 'paragraph',
	content: [{ type: 'text', text }],
})

const list = (...items: string[]): BlockJson => ({
	type: 'bulletList',
	content: items.map((item) => ({ type: 'listItem', content: [paragraph(item)] })),
})

const same = (blockId: string, moved = false): RedlineEntry => ({
	kind: 'unchanged',
	blockId,
	json: paragraph(blockId),
	moved,
})

const added = (blockId: string): RedlineEntry => ({
	kind: 'added',
	blockId,
	json: paragraph(blockId),
})

/** What a fold reads as, with one letter per shown entry and the folded count in
 * brackets: `a b [3] c`. */
function shape(items: ReturnType<typeof foldUnchanged>): string {
	return items
		.map((item) =>
			item.kind === 'fold' ? `[${item.entries.length}]` : item.entry.blockId,
		)
		.join(' ')
}

describe('folding unchanged paragraphs', () => {
	it('keeps one paragraph of context either side of a change', () => {
		const entries = [
			added('x'),
			...['a', 'b', 'c', 'd', 'e'].map((id) => same(id)),
			added('y'),
		]

		expect(shape(foldUnchanged(entries))).toBe('x a [3] e y')
	})

	it('folds right up to the top and the foot of the piece', () => {
		const entries = [
			...['a', 'b', 'c', 'd'].map((id) => same(id)),
			added('x'),
			...['e', 'f', 'g', 'h'].map((id) => same(id)),
		]

		expect(shape(foldUnchanged(entries))).toBe('[3] d x e [3]')
	})

	it('leaves a stretch open when folding it would hide fewer than three', () => {
		const entries = [added('x'), same('a'), same('b'), same('c'), same('d'), added('y')]

		expect(shape(foldUnchanged(entries))).toBe('x a b c d y')
	})

	it('never folds a moved paragraph', () => {
		const entries = ['a', 'b', 'c', 'd'].map((id) => same(id, id === 'c'))

		expect(shape(foldUnchanged(entries, { shortest: 1 }))).toBe('[1] b c d')
	})

	it('never folds a paragraph it is told to keep', () => {
		const entries = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'].map((id) => same(id))

		expect(shape(foldUnchanged(entries, { keep: new Set(['e']) }))).toBe('[3] d e f [3]')
	})

	it('folds a whole unchanged piece into one line', () => {
		const entries = ['a', 'b', 'c', 'd'].map((id) => same(id))
		const items = foldUnchanged(entries)

		expect(shape(items)).toBe('[4]')
		expect(items[0]).toMatchObject({ kind: 'fold', id: 'a' })
	})

	it('counts what it folded in the writer’s words', () => {
		expect(foldLabel(12)).toBe('12 unchanged paragraphs')
		expect(foldLabel(1)).toBe('1 unchanged paragraph')
	})
})

describe('the lines a changed Block is drawn in', () => {
	it('reads a paragraph as one line', () => {
		expect(blockLines(paragraph('One line.'))).toEqual(['One line.'])
	})

	it('reads a list as one line per item', () => {
		expect(blockLines(list('first', 'second'))).toEqual(['first', 'second'])
	})

	it('reads a section break as no lines', () => {
		expect(blockLines({ type: 'horizontalRule' })).toEqual([])
	})

	// `blockText` would read "firstsecond", and the change would land on a word
	// that is not in the piece.
	it('keeps an added item’s words apart from the item before it', () => {
		const lines = lineRuns(list('first', 'second'), list('first', 'second', 'third'))

		expect(lines).toHaveLength(3)
		expect(lines[2]).toEqual([{ kind: 'added', text: 'third' }])
		expect(lines[0]).toEqual([{ kind: 'same', text: 'first' }])
	})

	it('marks the words a paragraph changed', () => {
		const [line] = lineRuns(
			paragraph('rose from 9 to 27'),
			paragraph('rose from 9 to 31'),
		)

		expect(line).toEqual([
			{ kind: 'same', text: 'rose from 9 to ' },
			{ kind: 'removed', text: '27' },
			{ kind: 'added', text: '31' },
		])
	})
})

describe('keptShare', () => {
	it('is 1 for a Block whose words all stay', () => {
		expect(keptShare(lineRuns(paragraph('one two'), paragraph('one two')))).toBe(1)
	})

	it('is 0 for a Block rewritten from scratch', () => {
		expect(keptShare(lineRuns(paragraph('one two'), paragraph('three four')))).toBe(0)
	})

	it('counts a kept word once on each side', () => {
		// "aa" kept on both sides (4 letters) against "bb" removed and "cc" added.
		expect(
			keptShare([
				[
					{ kind: 'same', text: 'aa' },
					{ kind: 'removed', text: 'bb' },
					{ kind: 'added', text: 'cc' },
				],
			]),
		).toBe(0.5)
	})
})
