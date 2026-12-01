import { describe, expect, it } from 'vitest'

import { pageMarker } from '../../src/client/documents/pages'
import {
	findMatches,
	heldMatch,
	matchCount,
	matchesByPage,
	segments,
	stepMatch,
} from '../../src/client/documents/reading'

/** The reading view's search: what it finds across a document's pages, how
 * Enter and Shift+Enter step through what it found, and how a page's text is
 * cut for highlighting. */

const pages = [
	{ key: 4, text: 'The river rose in March.' },
	{ key: 1, text: '' },
	{ key: 7, text: 'A second river, and the River Wye.' },
]

describe('finding a query across the pages', () => {
	it('finds every match in reading order, keyed to its page', () => {
		const matches = findMatches(pages, 'river')

		expect(matches).toEqual([
			{ index: 0, page: 4, start: 4, end: 9 },
			{ index: 1, page: 7, start: 9, end: 14 },
			{ index: 2, page: 7, start: 24, end: 29 },
		])
	})

	it('ignores case', () => {
		expect(findMatches(pages, 'RIVER WYE')).toEqual([
			{ index: 0, page: 7, start: 24, end: 33 },
		])
	})

	it('finds nothing for a query with no words', () => {
		expect(findMatches(pages, '')).toEqual([])
		expect(findMatches(pages, '   ')).toEqual([])
	})

	it('finds nothing on a page with no text', () => {
		expect(findMatches([{ key: 1, text: '' }], 'river')).toEqual([])
	})

	// A scan keeps the line breaks of the printed page, so a phrase the writer
	// remembers can sit across two lines.
	it('matches a phrase across a line break and repeated spaces', () => {
		const broken = [{ key: 2, text: 'the river\nrose,  then fell' }]

		expect(
			findMatches(broken, 'river rose').map(({ start, end }) => [start, end]),
		).toEqual([[4, 14]])
		expect(
			findMatches(broken, 'rose, then').map(({ start, end }) => [start, end]),
		).toEqual([[10, 21]])
	})

	it('takes regular expression characters literally', () => {
		const priced = [{ key: 1, text: 'It cost $3.50 (in 1902), or 3x50.' }]

		expect(findMatches(priced, '$3.50 (in').map(({ start }) => start)).toEqual([8])
		expect(findMatches(priced, '3.50')).toHaveLength(1)
		expect(findMatches(priced, '.*')).toEqual([])
	})

	it('groups the matches by page, each group in order', () => {
		const byPage = matchesByPage(findMatches(pages, 'river'))

		expect([...byPage.keys()]).toEqual([4, 7])
		expect(byPage.get(7)?.map((match) => match.index)).toEqual([1, 2])
		expect(byPage.has(1)).toBe(false)
	})
})

describe('stepping through the matches', () => {
	it('moves forward with Enter and back with Shift+Enter', () => {
		expect(stepMatch(0, 17, 1)).toBe(1)
		expect(stepMatch(4, 17, -1)).toBe(3)
	})

	it('wraps past the last match to the first, and back', () => {
		expect(stepMatch(16, 17, 1)).toBe(0)
		expect(stepMatch(0, 17, -1)).toBe(16)
	})

	it('stays on the one match there is', () => {
		expect(stepMatch(0, 1, 1)).toBe(0)
		expect(stepMatch(0, 1, -1)).toBe(0)
	})

	it('has nowhere to go with no matches', () => {
		expect(stepMatch(0, 0, 1)).toBe(-1)
		expect(stepMatch(-1, 0, -1)).toBe(-1)
	})

	it('starts from an end when it holds no match yet', () => {
		expect(stepMatch(-1, 5, 1)).toBe(0)
		expect(stepMatch(-1, 5, -1)).toBe(4)
	})

	// A scan can land, or be replaced, while the writer is searching, and the
	// count shrinks under the match they were on.
	it('holds the current match within a count that shrank', () => {
		expect(heldMatch(9, 4)).toBe(3)
		expect(heldMatch(2, 4)).toBe(2)
		expect(heldMatch(2, 0)).toBe(-1)
	})
})

describe('the match count', () => {
	it('counts from 1', () => {
		expect(matchCount('river', 3, 17)).toBe('4 of 17')
	})

	it('says so when nothing matches', () => {
		expect(matchCount('estuary', -1, 0)).toBe('no matches')
	})

	it('says nothing before the query has a word', () => {
		expect(matchCount('  ', -1, 0)).toBe('')
	})
})

describe('cutting a page at its matches', () => {
	const text = 'A second river, and the River Wye.'
	const matches = matchesByPage(findMatches(pages, 'river')).get(7) ?? []

	it('alternates plain text and matches, carrying each match’s index', () => {
		expect(segments(text, matches)).toEqual([
			{ text: 'A second ', match: null },
			{ text: 'river', match: 1 },
			{ text: ', and the ', match: null },
			{ text: 'River', match: 2 },
			{ text: ' Wye.', match: null },
		])
	})

	it('keeps the whole text when there are no matches', () => {
		expect(segments(text, [])).toEqual([{ text, match: null }])
	})

	it('leaves no empty runs at the edges', () => {
		const whole = findMatches([{ key: 1, text: 'river' }], 'river')

		expect(segments('river', whole)).toEqual([{ text: 'river', match: 0 }])
	})

	it('puts the text back together unchanged', () => {
		expect(
			segments(text, matches)
				.map((run) => run.text)
				.join(''),
		).toBe(text)
	})
})

describe('the page marker', () => {
	it('names a named page by its place and name', () => {
		expect(pageMarker(3, 'diagrams')).toBe('3. diagrams')
	})

	it('numbers a page with no name', () => {
		expect(pageMarker(3, null)).toBe('p. 3')
	})
})
