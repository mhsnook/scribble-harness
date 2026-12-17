import type { JSONContent } from '@tiptap/core'
import type { Node as PmNode, Schema } from '@tiptap/pm/model'

import { type BlockJson, type BlockRow, placeOrds } from '../../shared/draft'

/** The attribute `UniqueID` writes, and the DOM attribute it renders as. */
export const BLOCK_ID_ATTR = 'block-id'

/** One Block as the editor holds it, before it has an `ord`. */
export interface BlockEntry {
	id: string
	json: BlockJson
}

export function mintBlockId(): string {
	return crypto.randomUUID()
}

/**
 * Every node type the document will take as a top-level child, which is exactly
 * the set that can be a Block.
 *
 * Read off the schema rather than listed, because the list drifts: a bulleted
 * list and a blockquote are reachable from an input rule with no toolbar button,
 * and a Block type missing from here gets no id and is dropped on the next save.
 */
export function topLevelTypes(schema: Schema): string[] {
	const docContent = schema.nodes.doc.contentMatch

	return Object.values(schema.nodes)
		.filter((type) => docContent.matchType(type) !== null)
		.map((type) => type.name)
		.sort()
}

/**
 * Reads the Blocks out of a document, in document order.
 *
 * Only direct children of the doc, so **a Block is a top-level child** holds by
 * construction. Walking descendants instead would need a list of which types
 * count, and would silently drop the ones nobody remembered to add.
 */
export function toEntries(doc: PmNode): BlockEntry[] {
	const entries: BlockEntry[] = []

	doc.forEach((node) => {
		const id = node.attrs[BLOCK_ID_ATTR] as string | null | undefined
		if (id !== null && id !== undefined) {
			entries.push({ id, json: node.toJSON() as BlockJson })
		}
	})

	return entries
}

/** Gives each Block an `ord` by `placeOrds`, reusing the one it already had. */
export function assignOrds(
	entries: readonly BlockEntry[],
	previous: readonly BlockRow[],
): BlockRow[] {
	const ords = placeOrds(
		entries.map((entry) => entry.id),
		new Map(previous.map((row) => [row.id, row.ord])),
	)

	return entries.map((entry, i) => ({ id: entry.id, ord: ords[i]!, json: entry.json }))
}

export function toRows(doc: PmNode, previous: readonly BlockRow[]): BlockRow[] {
	return assignOrds(toEntries(doc), previous)
}

/**
 * Builds the document the editor opens with.
 *
 * The id is written from the row rather than trusted from the stored content,
 * so the column stays authoritative and the two cannot drift. Without it
 * `UniqueID` mints fresh ids on load and every note anchored to a Block is
 * orphaned by opening the Article.
 *
 * Returns `undefined` for an empty Draft: the doc takes `block+`, so a document
 * with no content is not a valid one — let the editor build its own.
 */
export function toDoc(rows: readonly BlockRow[]): JSONContent | undefined {
	if (rows.length === 0) return undefined

	return {
		type: 'doc',
		content: [...rows]
			.sort((a, b) => a.ord - b.ord)
			.map((row) => ({
				...row.json,
				attrs: { ...(row.json.attrs as object | undefined), [BLOCK_ID_ATTR]: row.id },
			})),
	}
}
