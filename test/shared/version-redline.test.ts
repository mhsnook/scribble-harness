import { describe, expect, it } from 'vitest'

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
