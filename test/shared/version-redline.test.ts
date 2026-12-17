import { describe, expect, it } from 'vitest'

import { type BlockJson, blockLines, blockText, lineText } from '../../src/shared/draft'
import {
	type RedlineEntry,
	redline,
	type WordRun,
	wordRuns,
} from '../../src/shared/version'
import { boldPara, link, para, snap } from './version-fixtures'

/** Each entry as `kind:id`, with `+moved` when the Block moved. */
function shape(entries: RedlineEntry[]): string[] {
	return entries.map(
		(entry) =>
			`${entry.kind}:${entry.blockId}${'moved' in entry && entry.moved ? '+moved' : ''}`,
	)
}

function sideText(runs: WordRun[], side: 'before' | 'after'): string {
	const skipped = side === 'before' ? 'added' : 'removed'

	return runs
		.filter((run) => run.kind !== skipped)
		.map((run) => run.text)
		.join('')
}

describe('a Redline between two snapshots', () => {
	const before = snap([
		['b1', 'The bridge opened in 1932.'],
		['b2', 'It cost ten million pounds.'],
		['b3', 'Engineers came from Leeds.'],
	])

	it('marks every Block unchanged when nothing changed', () => {
		expect(shape(redline(before, before).entries)).toEqual([
			'unchanged:b1',
			'unchanged:b2',
			'unchanged:b3',
		])
	})

	it('names an added, a removed and a changed Block', () => {
		const after = snap([
			['b1', 'The bridge opened in 1933.'],
			['b2', 'It cost ten million pounds.'],
			['b4', 'Nobody was hurt.'],
		])

		expect(shape(redline(before, after).entries)).toEqual([
			'changed:b1',
			'unchanged:b2',
			'removed:b3',
			'added:b4',
		])
	})

	it('carries the word runs of a changed Block', () => {
		const after = snap([
			['b1', 'The old bridge opened in 1933.'],
			['b2', 'It cost ten million pounds.'],
			['b3', 'Engineers came from Leeds.'],
		])
		const changed = redline(before, after).entries[0]

		expect(changed).toMatchObject({
			kind: 'changed',
			formattingOnly: false,
			moved: false,
		})
		if (changed.kind !== 'changed') return
		expect(changed.runs).toEqual([
			{ kind: 'same', text: 'The ' },
			{ kind: 'added', text: 'old ' },
			{ kind: 'same', text: 'bridge opened in ' },
			{ kind: 'removed', text: '1932' },
			{ kind: 'added', text: '1933' },
			{ kind: 'same', text: '.' },
		])
	})

	it('flags a Block whose JSON changed and whose text did not as formatting only', () => {
		const after = snap([
			['b1', boldPara('The bridge opened in 1932.')],
			['b2', 'It cost ten million pounds.'],
			['b3', 'Engineers came from Leeds.'],
		])
		const changed = redline(before, after).entries[0]

		expect(changed).toMatchObject({
			kind: 'changed',
			formattingOnly: true,
			runs: [{ kind: 'same', text: 'The bridge opened in 1932.' }],
		})
	})

	it('reports a Block that only moved as unchanged and moved', () => {
		const after = snap([
			['b3', 'Engineers came from Leeds.'],
			['b1', 'The bridge opened in 1932.'],
			['b2', 'It cost ten million pounds.'],
		])

		expect(shape(redline(before, after).entries)).toEqual([
			'unchanged:b3+moved',
			'unchanged:b1',
			'unchanged:b2',
		])
	})

	it('reports a Block that moved and changed as both', () => {
		const after = snap([
			['b2', 'It cost ten million pounds.'],
			['b3', 'Engineers came from Leeds.'],
			['b1', 'The bridge opened in 1933.'],
		])

		expect(shape(redline(before, after).entries)).toEqual([
			'unchanged:b2',
			'unchanged:b3',
			'changed:b1+moved',
		])
	})

	it('places a removed Block after the nearest earlier Block that survives', () => {
		const longer = snap([
			['b1', 'One.'],
			['b2', 'Two.'],
			['b3', 'Three.'],
			['b4', 'Four.'],
		])
		const after = snap([
			['b1', 'One.'],
			['b5', 'Five.'],
			['b4', 'Four.'],
		])

		expect(shape(redline(longer, after).entries)).toEqual([
			'unchanged:b1',
			'removed:b2',
			'removed:b3',
			'added:b5',
			'unchanged:b4',
		])
	})

	it('places a removed first Block at the start', () => {
		const after = snap([
			['b2', 'It cost ten million pounds.'],
			['b3', 'Engineers came from Leeds.'],
		])

		expect(shape(redline(before, after).entries)).toEqual([
			'removed:b1',
			'unchanged:b2',
			'unchanged:b3',
		])
	})

	it('keeps the content of each side on its entry', () => {
		const after = snap([['b9', 'New.']])
		const entries = redline(before, after).entries

		expect(entries.find((entry) => entry.blockId === 'b1')).toEqual({
			kind: 'removed',
			blockId: 'b1',
			json: para('The bridge opened in 1932.'),
		})
		expect(entries.find((entry) => entry.blockId === 'b9')).toEqual({
			kind: 'added',
			blockId: 'b9',
			json: para('New.'),
		})
	})

	it('answers which References were added, removed or changed', () => {
		const was = snap([], [link('r1'), link('r2'), link('r3')])
		const now = snap(
			[],
			[link('r1'), link('r2', 'https://example.org/moved'), link('r4')],
		)

		expect(redline(was, now).references).toEqual({
			added: [link('r4')],
			removed: [link('r3')],
			changed: [{ before: link('r2'), after: link('r2', 'https://example.org/moved') }],
		})
	})

	it('reads a Block id that names a prototype property as an id', () => {
		const after = snap([['constructor', 'Odd id.']])

		expect(shape(redline(snap([]), after).entries)).toEqual(['added:constructor'])
	})
})

describe('word runs', () => {
	const pairs: [string, string][] = [
		['The cat sat  on the mat.', 'The dog sat on a mat!'],
		['', 'All new.'],
		['All gone.', ''],
		['Line one\nline two', 'Line one line two'],
		['Same text.', 'Same text.'],
	]

	it.each(pairs)('join back into both texts: %j → %j', (before, after) => {
		const runs = wordRuns(before, after)

		expect(sideText(runs, 'before')).toBe(before)
		expect(sideText(runs, 'after')).toBe(after)
	})
})

describe('a changed Block that has lines', () => {
	const text = (value: string) => ({ type: 'text', text: value })
	const list = (...items: string[]): BlockJson => ({
		type: 'bulletList',
		content: items.map((item) => ({
			type: 'listItem',
			content: [{ type: 'paragraph', content: [text(item)] }],
		})),
	})
	const broken = (...lines: string[]): BlockJson => ({
		type: 'paragraph',
		content: lines.flatMap((line, index) =>
			index === 0 ? [text(line)] : [{ type: 'hardBreak' }, text(line)],
		),
	})

	function runsOf(before: BlockJson, after: BlockJson): WordRun[] {
		const entry = redline(
			{ order: ['b1'], blocks: { b1: before }, references: {} },
			{ order: ['b1'], blocks: { b1: after }, references: {} },
		).entries[0]
		if (entry.kind !== 'changed') throw new Error(`b1 is ${entry.kind}`)
		return entry.runs
	}

	it('reads one line per list item and one per hard break', () => {
		expect(blockLines(list('one', 'two'))).toEqual(['one', 'two'])
		expect(blockLines(broken('first', 'second'))).toEqual(['first', 'second'])
		expect(blockLines({ type: 'horizontalRule' })).toEqual([])
	})

	it('keeps the last word of one item apart from the first of the next', () => {
		const runs = runsOf(
			list('a design board', 'a heritage review'),
			list('a design board', 'a heritage consultation'),
		)

		expect(runs).toContainEqual({ kind: 'removed', text: 'review' })
		expect(runs.some((run) => run.text.includes('boarda'))).toBe(false)
	})

	it('joins its runs back into the lines of each side', () => {
		const before = list('one', 'two', 'three')
		const after = list('one', 'two and a half', 'four')
		const runs = runsOf(before, after)

		expect(sideText(runs, 'before')).toBe(lineText(before))
		expect(sideText(runs, 'after')).toBe(lineText(after))
	})

	// A Redline draws each line apart, so a break added or taken out has no word
	// to carry a mark, and only the formatting label says the Block changed.
	function entryOf(before: BlockJson, after: BlockJson) {
		return redline(
			{ order: ['b1'], blocks: { b1: before }, references: {} },
			{ order: ['b1'], blocks: { b1: after }, references: {} },
		).entries[0]
	}

	it('calls a hard break added or taken out a change of formatting', () => {
		expect(entryOf(broken('one two'), broken('one', 'two'))).toMatchObject({
			kind: 'changed',
			formattingOnly: true,
		})
		expect(entryOf(broken('one', 'two'), broken('one two'))).toMatchObject({
			kind: 'changed',
			formattingOnly: true,
		})
	})

	it('still calls a word split by a space, or a break beside new words, a change of words', () => {
		expect(entryOf(broken('onetwo'), broken('one two'))).toMatchObject({
			formattingOnly: false,
		})
		expect(entryOf(broken('onetwo'), broken('one', 'two'))).toMatchObject({
			formattingOnly: false,
		})
		expect(entryOf(broken('one two'), broken('one', 'three'))).toMatchObject({
			formattingOnly: false,
		})
	})

	it('has blockText join the lines with a space, so list items stay apart', () => {
		expect(blockText(list('one', 'two'))).toBe('one two')
		expect(blockText(broken('one', 'two'))).toBe('one two')
	})
})
