import type { BlockJson } from '../../src/shared/draft'
import type { Reference } from '../../src/shared/plan/schema'
import type { Snapshot } from '../../src/shared/version'

/** Snapshots built from plain text, for the Version tests. */

export function para(text: string): BlockJson {
	return { type: 'paragraph', content: text === '' ? [] : [{ type: 'text', text }] }
}

/** The same words as `para`, set in bold. */
export function boldPara(text: string): BlockJson {
	return {
		type: 'paragraph',
		content: [{ type: 'text', text, marks: [{ type: 'bold' }] }],
	}
}

export function link(id: string, url = `https://example.com/${id}`): Reference {
	return {
		id,
		provenance: { type: 'writer' },
		nodeId: null,
		type: 'link',
		source: { url },
	}
}

/** A snapshot from `[id, text]` pairs in reading order. A pair may carry JSON in
 * place of text. */
export function snap(
	blocks: [string, string | BlockJson][],
	references: Reference[] = [],
): Snapshot {
	return {
		order: blocks.map(([id]) => id),
		blocks: Object.fromEntries(
			blocks.map(([id, content]) => [
				id,
				typeof content === 'string' ? para(content) : content,
			]),
		),
		references: Object.fromEntries(
			references.map((reference) => [reference.id, reference]),
		),
	}
}

/** Each Block's text in reading order, so a test can state a snapshot as one line. */
export function texts(snapshot: Snapshot): string[] {
	return snapshot.order.map((id) => {
		const content =
			(snapshot.blocks[id] as { content?: { text: string }[] }).content ?? []

		return `${id}:${content.map((node) => node.text).join('')}`
	})
}
