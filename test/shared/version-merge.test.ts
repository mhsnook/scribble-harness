import { describe, expect, it } from 'vitest'

import { type MergeResult, mergeSnapshots, type Snapshot } from '../../src/shared/version'
import { link, para, snap, texts } from './version-fixtures'

const base = snap(
	[
		['b1', 'One.'],
		['b2', 'Two.'],
		['b3', 'Three.'],
	],
	[link('r1')],
)

function merged(result: MergeResult): Snapshot {
	if (!result.ok) throw new Error('The merge answered Conflicts.')

	return result.snapshot
}

describe('merging a Revision into the Draft', () => {
	it('takes a Block changed on one side from that side', () => {
		const draft = snap([
			['b1', 'One, edited in the Draft.'],
			['b2', 'Two.'],
			['b3', 'Three.'],
		])
		const revision = snap([
			['b1', 'One.'],
			['b2', 'Two.'],
			['b3', 'Three, revised.'],
		])

		expect(texts(merged(mergeSnapshots({ base, draft, revision })))).toEqual([
			'b1:One, edited in the Draft.',
			'b2:Two.',
			'b3:Three, revised.',
		])
	})

	it('takes a Block changed the same way on both sides', () => {
		const both = snap([
			['b1', 'One!'],
			['b2', 'Two.'],
			['b3', 'Three.'],
		])
		const result = mergeSnapshots({ base, draft: both, revision: both })

		expect(result).toMatchObject({ ok: true, conflicts: [] })
		expect(texts(merged(result))).toEqual(['b1:One!', 'b2:Two.', 'b3:Three.'])
	})

	it('removes a Block the Revision removed and the Draft left alone', () => {
		const revision = snap([
			['b1', 'One.'],
			['b3', 'Three.'],
		])

		expect(merged(mergeSnapshots({ base, draft: base, revision })).order).toEqual([
			'b1',
			'b3',
		])
	})

	it('removes a Block the Draft removed and the Revision left alone', () => {
		const draft = snap([
			['b1', 'One.'],
			['b3', 'Three.'],
		])

		expect(merged(mergeSnapshots({ base, draft, revision: base })).order).toEqual([
			'b1',
			'b3',
		])
	})

	it('keeps the Draft References, whatever the Revision holds', () => {
		const draft = snap(
			[
				['b1', 'One.'],
				['b2', 'Two.'],
				['b3', 'Three.'],
			],
			[link('r1'), link('r2')],
		)
		const revision = snap(
			[
				['b1', 'One.'],
				['b2', 'Two.'],
				['b3', 'Three.'],
			],
			[],
		)

		expect(merged(mergeSnapshots({ base, draft, revision })).references).toEqual({
			r1: link('r1'),
			r2: link('r2'),
		})
	})
})

describe('Conflicts', () => {
	const changedOnBoth = {
		base,
		draft: snap([
			['b1', 'One.'],
			['b2', 'Two, says the Draft.'],
			['b3', 'Three.'],
		]),
		revision: snap([
			['b1', 'One.'],
			['b2', 'Two, says the Revision.'],
			['b3', 'Three.'],
		]),
	}

	it('answers a Block changed differently on both sides as a Conflict', () => {
		expect(mergeSnapshots(changedOnBoth)).toEqual({
			ok: false,
			conflicts: [
				{
					blockId: 'b2',
					kind: 'changed-on-both',
					base: para('Two.'),
					draft: para('Two, says the Draft.'),
					revision: para('Two, says the Revision.'),
					pick: null,
				},
			],
		})
	})

	it('answers a Block the Draft removed and the Revision changed as a Conflict', () => {
		const result = mergeSnapshots({
			base,
			draft: snap([
				['b1', 'One.'],
				['b3', 'Three.'],
			]),
			revision: snap([
				['b1', 'One.'],
				['b2', 'Two, revised.'],
				['b3', 'Three.'],
			]),
		})

		expect(result).toMatchObject({
			ok: false,
			conflicts: [{ blockId: 'b2', kind: 'removed-in-draft', draft: null }],
		})
	})

	it('answers a Block the Revision removed and the Draft changed as a Conflict', () => {
		const result = mergeSnapshots({
			base,
			draft: snap([
				['b1', 'One.'],
				['b2', 'Two, edited.'],
				['b3', 'Three.'],
			]),
			revision: snap([
				['b1', 'One.'],
				['b3', 'Three.'],
			]),
		})

		expect(result).toMatchObject({
			ok: false,
			conflicts: [{ blockId: 'b2', kind: 'removed-in-revision', revision: null }],
		})
	})

	it('answers two Blocks added under one id with different content as a Conflict', () => {
		const result = mergeSnapshots({
			base,
			draft: snap([
				['b1', 'One.'],
				['b2', 'Two.'],
				['b3', 'Three.'],
				['b9', 'Draft.'],
			]),
			revision: snap([
				['b1', 'One.'],
				['b2', 'Two.'],
				['b3', 'Three.'],
				['b9', 'Revision.'],
			]),
		})

		expect(result).toMatchObject({
			ok: false,
			conflicts: [{ blockId: 'b9', kind: 'changed-on-both', base: null }],
		})
	})

	it('takes the picked side and lists the Conflict with its pick', () => {
		const result = mergeSnapshots(changedOnBoth, { b2: 'revision' })

		expect(result).toMatchObject({
			ok: true,
			conflicts: [{ blockId: 'b2', pick: 'revision' }],
		})
		expect(texts(merged(result))).toContain('b2:Two, says the Revision.')
		expect(texts(merged(mergeSnapshots(changedOnBoth, { b2: 'draft' })))).toContain(
			'b2:Two, says the Draft.',
		)
	})

	it('refuses while one Conflict of two has no pick', () => {
		const result = mergeSnapshots(
			{
				base,
				draft: snap([
					['b1', 'One, Draft.'],
					['b2', 'Two, Draft.'],
					['b3', 'Three.'],
				]),
				revision: snap([
					['b1', 'One, Revision.'],
					['b2', 'Two, Revision.'],
					['b3', 'Three.'],
				]),
			},
			{ b1: 'draft' },
		)

		expect(result.ok).toBe(false)
		expect(result.conflicts.map((conflict) => [conflict.blockId, conflict.pick])).toEqual(
			[
				['b1', 'draft'],
				['b2', null],
			],
		)
	})

	it('removes the Block when the pick is the side that removed it', () => {
		const input = {
			base,
			draft: snap([
				['b1', 'One.'],
				['b2', 'Two, edited.'],
				['b3', 'Three.'],
			]),
			revision: snap([
				['b1', 'One.'],
				['b3', 'Three.'],
			]),
		}

		expect(merged(mergeSnapshots(input, { b2: 'revision' })).order).toEqual(['b1', 'b3'])
		expect(merged(mergeSnapshots(input, { b2: 'draft' })).order).toEqual([
			'b1',
			'b2',
			'b3',
		])
	})

	it('puts a Block the Draft removed back in its Revision place when the Revision is picked', () => {
		const result = mergeSnapshots(
			{
				base,
				draft: snap([
					['b1', 'One.'],
					['b3', 'Three.'],
				]),
				revision: snap([
					['b1', 'One.'],
					['b2', 'Two, revised.'],
					['b3', 'Three.'],
				]),
			},
			{ b2: 'revision' },
		)

		expect(texts(merged(result))).toEqual(['b1:One.', 'b2:Two, revised.', 'b3:Three.'])
	})

	it('ignores a pick for a Block that is not a Conflict', () => {
		const revision = snap([
			['b1', 'One.'],
			['b2', 'Two, revised.'],
			['b3', 'Three.'],
		])

		expect(
			texts(merged(mergeSnapshots({ base, draft: base, revision }, { b2: 'draft' }))),
		).toContain('b2:Two, revised.')
	})
})

describe('the merged order', () => {
	it('puts a Block the Revision added after the nearest earlier Block the Draft still holds', () => {
		const draft = snap([
			['b1', 'One.'],
			['b3', 'Three.'],
		])
		const revision = snap([
			['b1', 'One.'],
			['b2', 'Two.'],
			['n1', 'New after two.'],
			['n2', 'And another.'],
			['b3', 'Three.'],
		])

		expect(merged(mergeSnapshots({ base, draft, revision })).order).toEqual([
			'b1',
			'n1',
			'n2',
			'b3',
		])
	})

	it('puts a Block the Revision added before every other Block at the start', () => {
		const revision = snap([
			['n0', 'Opening.'],
			['b1', 'One.'],
			['b2', 'Two.'],
			['b3', 'Three.'],
		])
		const draft = snap([
			['b1', 'One.'],
			['b2', 'Two.'],
			['b3', 'Three.'],
			['d1', 'Draft end.'],
		])

		expect(merged(mergeSnapshots({ base, draft, revision })).order).toEqual([
			'n0',
			'b1',
			'b2',
			'b3',
			'd1',
		])
	})

	it('takes the Revision order when only the Revision reordered', () => {
		const revision = snap([
			['b3', 'Three.'],
			['b1', 'One.'],
			['b2', 'Two.'],
		])

		expect(merged(mergeSnapshots({ base, draft: base, revision })).order).toEqual([
			'b3',
			'b1',
			'b2',
		])
	})

	it('puts a Draft Block after the Block it followed when the Revision order leads', () => {
		const draft = snap([
			['b1', 'One.'],
			['b2', 'Two.'],
			['b3', 'Three.'],
			['d1', 'Draft end.'],
		])
		const revision = snap([
			['b3', 'Three.'],
			['b1', 'One.'],
			['b2', 'Two.'],
		])

		expect(merged(mergeSnapshots({ base, draft, revision })).order).toEqual([
			'b3',
			'd1',
			'b1',
			'b2',
		])
	})

	it('takes the Draft order when only the Draft reordered', () => {
		const draft = snap([
			['b2', 'Two.'],
			['b1', 'One.'],
			['b3', 'Three.'],
		])
		const revision = snap([
			['b1', 'One.'],
			['b2', 'Two.'],
			['b3', 'Three.'],
			['n1', 'New.'],
		])

		expect(merged(mergeSnapshots({ base, draft, revision })).order).toEqual([
			'b2',
			'b1',
			'b3',
			'n1',
		])
	})

	it('keeps the Draft order when both sides reordered differently, without a Conflict', () => {
		const draft = snap([
			['b2', 'Two.'],
			['b1', 'One.'],
			['b3', 'Three.'],
		])
		const revision = snap([
			['b3', 'Three.'],
			['b1', 'One.'],
			['b2', 'Two.'],
		])
		const result = mergeSnapshots({ base, draft, revision })

		expect(result).toMatchObject({ ok: true, conflicts: [] })
		expect(merged(result).order).toEqual(['b2', 'b1', 'b3'])
	})
})

/** A seeded generator, so a failing case reproduces. */
function random(seed: number): () => number {
	let state = seed
	return () => {
		state = (state * 1103515245 + 12345) % 2 ** 31
		return state / 2 ** 31
	}
}

/** One side's edits to `from`: some Blocks changed, removed, moved or added. */
function edited(from: Snapshot, next: () => number, side: string): Snapshot {
	const pairs: [string, string][] = []
	for (const id of from.order) {
		const roll = next()
		if (roll < 0.15) continue
		const text = texts({ ...from, order: [id] })[0].split(':')[1]
		pairs.push([id, roll < 0.35 ? `${text} ${side}` : text])
		if (next() < 0.15) pairs.push([`${side}${pairs.length}`, `Added by ${side}.`])
	}
	if (pairs.length > 1 && next() < 0.3) pairs.push(pairs.shift() as [string, string])

	return snap(pairs, Object.values(from.references))
}

describe('merge properties', () => {
	const cases = Array.from({ length: 60 }, (_, seed) => {
		const next = random(seed + 1)
		const start = snap(
			Array.from({ length: 2 + Math.floor(next() * 6) }, (_, index) => [
				`b${index}`,
				`Block ${index}.`,
			]),
			[link('r1')],
		)

		return {
			seed,
			start,
			draft: edited(start, next, 'd'),
			revision: edited(start, next, 'r'),
		}
	})

	it.each(cases)(
		'returns the Draft when the Revision is the base (seed $seed)',
		(input) => {
			expect(
				merged(
					mergeSnapshots({
						base: input.start,
						draft: input.draft,
						revision: input.start,
					}),
				),
			).toEqual(input.draft)
		},
	)

	it.each(cases)(
		'returns the Revision Blocks when the Draft is the base (seed $seed)',
		(input) => {
			const result = merged(
				mergeSnapshots({
					base: input.start,
					draft: input.start,
					revision: input.revision,
				}),
			)

			expect(result.order).toEqual(input.revision.order)
			expect(result.blocks).toEqual(input.revision.blocks)
		},
	)

	it.each(cases)('answers the same thing twice (seed $seed)', (input) => {
		const picks = { b0: 'revision', b1: 'draft', b2: 'revision' } as const
		const first = mergeSnapshots({ base: input.start, ...input }, picks)
		const second = mergeSnapshots({ base: input.start, ...input }, picks)

		expect(JSON.stringify(second)).toBe(JSON.stringify(first))
	})
})
