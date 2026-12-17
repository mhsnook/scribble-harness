import { describe, expect, it } from 'vitest'

import {
	blockPath,
	ORDER_PATH,
	referencePath,
	snapshotFromBlocks,
	snapshotFromFiles,
	snapshotToBlocks,
	snapshotToFiles,
} from '../../src/shared/version'
import { link, para, snap } from './version-fixtures'

const sample = snap(
	[
		['b1', 'The bridge opened in 1932.'],
		['b2', ''],
		[
			'b3',
			{ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Cost' }] },
		],
	],
	[link('r1'), { ...link('r2'), type: 'quote', text: 'It cost ten million pounds.' }],
)

describe('writing a snapshot as files', () => {
	it('reads back the snapshot it wrote', () => {
		expect(snapshotFromFiles(snapshotToFiles(sample))).toEqual(sample)
	})

	it('names one file for the order, one per Block and one per Reference', () => {
		expect(Object.keys(snapshotToFiles(sample)).sort()).toEqual(
			[
				ORDER_PATH,
				blockPath('b1'),
				blockPath('b2'),
				blockPath('b3'),
				referencePath('r1'),
				referencePath('r2'),
			].sort(),
		)
		expect(blockPath('b1')).toBe('draft/blocks/b1.json')
		expect(referencePath('r1')).toBe('references/r1.json')
	})

	it('puts one id per line in the order file', () => {
		expect(snapshotToFiles(sample)[ORDER_PATH]).toBe('[\n  "b1",\n  "b2",\n  "b3"\n]\n')
	})

	it('writes byte-equal text for equal content built in another key order', () => {
		const shuffled = snap(
			[
				[
					'b1',
					{
						content: [{ text: 'The bridge opened in 1932.', type: 'text' }],
						type: 'paragraph',
					},
				],
				['b2', ''],
				[
					'b3',
					{
						content: [{ text: 'Cost', type: 'text' }],
						attrs: { level: 2 },
						type: 'heading',
					},
				],
			],
			[{ text: 'It cost ten million pounds.', ...link('r2'), type: 'quote' }, link('r1')],
		)

		expect(snapshotToFiles(shuffled)).toEqual(snapshotToFiles(sample))
	})

	it('refuses a Block id that is not one file name', () => {
		expect(() => snapshotToFiles(snap([['../b1', 'Escapes.']]))).toThrow(
			/Block "..\/b1" cannot be saved/,
		)
	})
})

describe('reading a Version from files', () => {
	const files = snapshotToFiles(sample)

	it('ignores a file it does not know', () => {
		const read = snapshotFromFiles({
			...files,
			'README.md': '# Notes',
			'draft/comments.json': '{',
			'references/nested/r9.json': '{',
		})

		expect(read).toEqual(sample)
	})

	it('ignores a Block file the order does not list', () => {
		const read = snapshotFromFiles({
			...files,
			[blockPath('b9')]: '{"type":"paragraph"}',
		})

		expect(read.order).toEqual(['b1', 'b2', 'b3'])
		expect(read.blocks).not.toHaveProperty('b9')
	})

	it('refuses a Version with no order file', () => {
		const { [ORDER_PATH]: _, ...rest } = files

		expect(() => snapshotFromFiles(rest)).toThrow(/has no draft\/order\.json/)
	})

	it('refuses an order that lists a Block with no file', () => {
		const { [blockPath('b2')]: _, ...rest } = files

		expect(() => snapshotFromFiles(rest)).toThrow(
			/lists Block b2, but this Version has no/,
		)
	})

	it('refuses an order that lists one Block twice', () => {
		expect(() => snapshotFromFiles({ ...files, [ORDER_PATH]: '["b1", "b1"]' })).toThrow(
			/draft\/order\.json does not hold.*twice/s,
		)
	})

	it('refuses a Block file that is not JSON', () => {
		expect(() => snapshotFromFiles({ ...files, [blockPath('b1')]: '{"type":' })).toThrow(
			'draft/blocks/b1.json is not JSON, so this Version cannot be read.',
		)
	})

	it('refuses Block content with no type', () => {
		expect(() => snapshotFromFiles({ ...files, [blockPath('b1')]: '{}' })).toThrow(
			/draft\/blocks\/b1\.json does not hold/,
		)
	})

	it('refuses a Reference the Plan schema would refuse', () => {
		const broken = JSON.stringify({ ...link('r1'), source: undefined })

		expect(() => snapshotFromFiles({ ...files, [referencePath('r1')]: broken })).toThrow(
			/references\/r1\.json does not hold/,
		)
	})

	it('refuses a Reference filed under another id', () => {
		expect(() =>
			snapshotFromFiles({ ...files, [referencePath('r3')]: JSON.stringify(link('r1')) }),
		).toThrow('references/r3.json holds Reference r1, which belongs in another file.')
	})
})

describe('a snapshot of the Draft table', () => {
	it('reads the rows in ord order', () => {
		const built = snapshotFromBlocks(
			[
				{ id: 'b2', ord: 1.5, json: para('Second.') },
				{ id: 'b1', ord: 1, json: para('First.') },
				{ id: 'b3', ord: 7, json: para('Third.') },
			],
			[link('r1')],
		)

		expect(built.order).toEqual(['b1', 'b2', 'b3'])
		expect(built.references).toEqual({ r1: link('r1') })
	})

	it('numbers the rows it writes back from 1, in reading order', () => {
		expect(
			snapshotToBlocks(
				snap([
					['b1', 'First.'],
					['b2', 'Second.'],
				]),
			),
		).toEqual([
			{ id: 'b1', ord: 1, json: para('First.') },
			{ id: 'b2', ord: 2, json: para('Second.') },
		])
	})
})
