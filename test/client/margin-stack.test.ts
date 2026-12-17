import { describe, expect, it } from 'vitest'

import {
	placeableCards,
	samePlaces,
	stackCards,
	wantedTop,
} from '../../src/client/lib/margin'

/**
 * Where a margin card sits: level with the first Block it names, and pushed down
 * past the card above it. The Draft's Notes and a Redline's Comments both read
 * this.
 */

const tops = new Map([
	['b1', 0],
	['b2', 100],
	['b3', 220],
])

const tall = (height: number) => () => height

describe('the top a card wants', () => {
	it('is the top of the first Block it names, whatever order it names them in', () => {
		expect(wantedTop(['b3', 'b2'], tops)).toBe(100)
	})

	it('skips a Block that is not drawn', () => {
		expect(wantedTop(['gone', 'b3'], tops)).toBe(220)
	})

	it('is null once every Block it names is gone', () => {
		expect(wantedTop(['gone'], tops)).toBeNull()
	})
})

describe('stacking the cards', () => {
	it('puts a card that has room level with its Block', () => {
		const placed = stackCards([{ id: 'c', blockIds: ['b2'] }], tops, tall(40), 8)

		expect(placed.get('c')).toBe(100)
	})

	it('pushes a card down past the one above, gap included', () => {
		const placed = stackCards(
			[
				{ id: 'first', blockIds: ['b1'] },
				{ id: 'second', blockIds: ['b2'] },
			],
			tops,
			tall(150),
			8,
		)

		expect(placed.get('first')).toBe(0)
		expect(placed.get('second')).toBe(158)
	})

	// The push-down is always downwards: a card that arrives first but sits lower
	// does not hold the cards above it down.
	it('stacks in document order rather than arriving order', () => {
		const placed = stackCards(
			[
				{ id: 'lower', blockIds: ['b3'] },
				{ id: 'upper', blockIds: ['b1'] },
			],
			tops,
			tall(40),
			8,
		)

		expect(placed.get('upper')).toBe(0)
		expect(placed.get('lower')).toBe(220)
	})

	it('keeps two cards on one Block in the order they arrive', () => {
		const placed = stackCards(
			[
				{ id: 'older', blockIds: ['b2'] },
				{ id: 'newer', blockIds: ['b2'] },
			],
			tops,
			tall(30),
			8,
		)

		expect(placed.get('older')).toBe(100)
		expect(placed.get('newer')).toBe(138)
	})

	it('gives no place to a card whose Blocks are gone', () => {
		const placed = stackCards([{ id: 'lost', blockIds: ['gone'] }], tops, tall(30))

		expect(placed.has('lost')).toBe(false)
	})
})

describe('whether a re-measure moved anything', () => {
	it('is the same when every card holds its top', () => {
		expect(samePlaces(new Map([['a', 1]]), new Map([['a', 1]]))).toBe(true)
	})

	it('differs when one card moved or one is new', () => {
		expect(samePlaces(new Map([['a', 1]]), new Map([['a', 2]]))).toBe(false)
		expect(
			samePlaces(
				new Map([['a', 1]]),
				new Map([
					['a', 1],
					['b', 2],
				]),
			),
		).toBe(false)
	})
})

describe('which cards the margin draws', () => {
	const cards = [
		{ id: 'kept', blockIds: ['b1'] },
		{ id: 'half', blockIds: ['gone', 'b2'] },
		{ id: 'orphaned', blockIds: ['gone'] },
	]

	it('leaves out a card whose paragraphs the prose does not hold', () => {
		expect(placeableCards(cards, new Set(['b1', 'b2'])).map((card) => card.id)).toEqual([
			'kept',
			'half',
		])
	})
})
