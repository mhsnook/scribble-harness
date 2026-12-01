/**
 * The in-page search of the reading view: finding a query in every page's
 * shown scan, stepping through the matches, and cutting a page's text into
 * plain and highlighted runs. Kept apart from `ReadingView` so it runs without
 * a browser.
 */

/** A page as the search reads it: its key and the text of its shown scan. */
export type SearchablePage = { key: number; text: string }

/** One match, in reading order. `index` is its place among every match in the
 * document, and `start` and `end` are offsets into its page's text. */
export type Match = { index: number; page: number; start: number; end: number }

/** A run of a page's text, and the match it belongs to, or null for text
 * between matches. */
export type Segment = { text: string; match: number | null }

const special = /[.*+?^${}()|[\]\\]/g

/** The query as a case-insensitive pattern, or null when it has no words.
 * Each run of spaces in the query matches any run of whitespace, so a phrase
 * still matches where the scan broke its line. */
export function searchPattern(query: string): RegExp | null {
	const words = query.trim().split(/\s+/).filter(Boolean)
	if (words.length === 0) return null

	return new RegExp(
		words.map((word) => word.replace(special, '\\$&')).join('\\s+'),
		'giu',
	)
}

/** Every match of the query across the pages, in reading order. */
export function findMatches(pages: readonly SearchablePage[], query: string): Match[] {
	const pattern = searchPattern(query)
	if (pattern === null) return []

	const matches: Match[] = []
	for (const { key, text } of pages) {
		for (const found of text.matchAll(pattern)) {
			matches.push({
				index: matches.length,
				page: key,
				start: found.index,
				end: found.index + found[0].length,
			})
		}
	}
	return matches
}

/** The matches grouped by page key, each group in reading order. */
export function matchesByPage(matches: readonly Match[]): Map<number, Match[]> {
	const byPage = new Map<number, Match[]>()
	for (const match of matches) {
		const held = byPage.get(match.page)
		if (held === undefined) byPage.set(match.page, [match])
		else held.push(match)
	}
	return byPage
}

/** The match a step lands on, wrapping past either end. -1 when there are no
 * matches. */
export function stepMatch(current: number, count: number, step: 1 | -1): number {
	if (count === 0) return -1
	if (current < 0 || current >= count) return step === 1 ? 0 : count - 1

	return (current + step + count) % count
}

/** The current match, held within the matches there are now, so a scan that
 * lands mid-search cannot leave it pointing past the end. -1 when there are
 * none. */
export function heldMatch(current: number, count: number): number {
	if (count === 0) return -1

	return Math.min(Math.max(current, 0), count - 1)
}

/** What the search bar says about the matches: "4 of 17", "no matches", or
 * nothing before the query has a word in it. */
export function matchCount(query: string, current: number, count: number): string {
	if (searchPattern(query) === null) return ''
	if (count === 0) return 'no matches'

	return `${current + 1} of ${count}`
}

/** A page's text cut at its matches. `matches` are this page's, in order. */
export function segments(text: string, matches: readonly Match[]): Segment[] {
	const runs: Segment[] = []
	let at = 0
	for (const match of matches) {
		if (match.start > at) runs.push({ text: text.slice(at, match.start), match: null })
		runs.push({ text: text.slice(match.start, match.end), match: match.index })
		at = match.end
	}
	if (at < text.length || runs.length === 0)
		runs.push({ text: text.slice(at), match: null })

	return runs
}
