import { z } from 'zod'

/**
 * The Draft — context.md. One row per Block, meaning per paragraph, ordered by
 * a fractional index so inserting between two Blocks renumbers neither.
 *
 * A Block's content is the editor's own JSON, carried as an opaque object —
 * docs/adr/0003 for why, and for what changing editor would then cost.
 */

/** One Block's content, as the editor serialises it. */
export type BlockJson = { type: string } & Record<string, unknown>

/** One Block row. */
export type BlockRow = {
	id: string
	/** Fractional index. Carried across edits so an insert renumbers nothing. */
	ord: number
	json: BlockJson
}

/**
 * What one save carries. A delta rather than the whole Draft, so a client can
 * only ever remove a Block it has already seen — a second tab's paragraph is
 * not deletable by a client that has never heard of it.
 */
export type DraftChange = {
	blocks: BlockRow[]
	removed: string[]
}

/** What the Article Agent answers a save with. The rows are not echoed, because the
 * client already holds them, and the editor owns the text either way. */
export type DraftSaved = {
	savedAt: number
	written: number
	removed: number
}

export const blockRowSchema = z.strictObject({
	id: z.string().min(1),
	// `JSON.stringify(NaN)` is `null`, so an ord that went wrong arrives as null
	// and is refused here rather than sorting arbitrarily on the next load.
	ord: z.number().finite(),
	// Loose, because the shape belongs to the editor. Only the discriminator the
	// document format guarantees is required.
	json: z.looseObject({ type: z.string().min(1) }),
})

export const draftChangeSchema = z.strictObject({
	blocks: z.array(blockRowSchema),
	removed: z.array(z.string().min(1)),
})

/**
 * What one Block reads as, with the formatting dropped.
 *
 * The content is the editor's own JSON and stays opaque everywhere else. This reads it
 * out as text, because a Review has to put the prose in a prompt and the Worker has no
 * editor to ask. This walks what every ProseMirror-shaped document guarantees — a node
 * holds `content`, and a leaf holds `text` — so it does not need to know which node
 * types exist. A Block with no text, a section break for instance, reads as an
 * empty string, and the caller decides what to do with that.
 */
export function blockText(json: BlockJson): string {
	const node = json as { text?: unknown; content?: unknown }

	if (typeof node.text === 'string') return node.text
	if (!Array.isArray(node.content)) return ''

	return node.content.map((child) => blockText(child as BlockJson)).join('')
}

/**
 * The lines one Block is drawn in, with the formatting dropped: one per list item
 * or quoted paragraph, and a new line at each hard break. A Block with no text has
 * none.
 *
 * `blockText` joins these with nothing between them, so the last word of one list
 * item and the first of the next run together. A comparison of words reads the
 * lines instead, joined by a line break.
 */
export function blockLines(json: BlockJson): string[] {
	const node = json as { text?: unknown; content?: unknown }

	if (typeof node.text === 'string') return [node.text]
	if (!Array.isArray(node.content)) return []

	const children = node.content as { type?: unknown; text?: unknown }[]
	const inline = children.some(
		(child) => typeof child.text === 'string' || child.type === 'hardBreak',
	)
	if (!inline) return children.flatMap((child) => blockLines(child as BlockJson))

	const lines = ['']
	for (const child of children) {
		if (child.type === 'hardBreak') lines.push('')
		else lines[lines.length - 1] += blockText(child as BlockJson)
	}

	return lines
}

/** A Block's lines joined by a line break: the text a Redline compares. */
export function lineText(json: BlockJson): string {
	return blockLines(json).join('\n')
}

/**
 * Where each Block sits, numbered from 1. Takes the Blocks already in reading
 * order, which is what `listBlocks` answers with.
 *
 * This is what "¶3" means, and it is derived rather than stored, because `ord` is a
 * fractional index that says what follows what and nothing about position. The
 * server numbers the prose it sends the model here, and the client numbers a
 * Note's anchor here, so the two cannot disagree about which paragraph ¶3 is.
 */
export function blockOrdinals(blocks: readonly BlockRow[]): Map<string, number> {
	return new Map(blocks.map((block, index) => [block.id, index + 1]))
}

/**
 * The `ord` each Block takes when the Blocks in `order` are written over rows that
 * held `previous`, in the same order as `order`. Shared, so the Draft Panel's saves
 * and an Accept landing on the Draft place Blocks by one rule.
 *
 * The longest run of Blocks whose previous ords still increase keeps them, so moving
 * one Block renumbers that Block and not the ones it passed. Every other Block takes
 * the midpoint between its neighbours, so an insert writes one row. Midpoints stop
 * separating after about 52 splits of one gap, and two equal ords sort arbitrarily,
 * so every Block is renumbered from 1 then.
 */
export function placeOrds(
	order: readonly string[],
	previous: ReadonlyMap<string, number>,
): number[] {
	const stays = longestKeptRun(order, previous)
	const ords: number[] = []
	let lastOrd = 0

	order.forEach((id, index) => {
		let ord = stays.has(id) ? previous.get(id)! : null

		if (ord === null) {
			const nextId = order.slice(index + 1).find((later) => stays.has(later))
			ord = nextId === undefined ? lastOrd + 1 : (lastOrd + previous.get(nextId)!) / 2
		}

		ords.push(ord)
		lastOrd = ord
	})

	const collapsed = ords.some((ord, index) => index > 0 && ord <= ords[index - 1]!)
	return collapsed ? ords.map((_, index) => index + 1) : ords
}

/**
 * The ids of the longest run of `order` whose previous ords increase. Only positive
 * ords count, because a placed Block takes an ord above 0.
 */
function longestKeptRun(
	order: readonly string[],
	previous: ReadonlyMap<string, number>,
): Set<string> {
	const kept = order.filter((id) => (previous.get(id) ?? 0) > 0)
	const ordOf = (id: string) => previous.get(id)!
	// `length[i]` is the longest run ending at `kept[i]`, and `before[i]` the index
	// before it in that run.
	const length: number[] = []
	const before: number[] = []
	let best = -1

	kept.forEach((id, i) => {
		length[i] = 1
		before[i] = -1
		for (let j = 0; j < i; j++) {
			if (ordOf(kept[j]!) < ordOf(id) && length[j]! + 1 > length[i]!) {
				length[i] = length[j]! + 1
				before[i] = j
			}
		}
		if (best === -1 || length[i]! > length[best]!) best = i
	})

	const run = new Set<string>()
	for (let i = best; i !== -1; i = before[i]!) run.add(kept[i]!)
	return run
}

/** Kept well under the row cap, because a Durable Object caps a row at 2 MB and one
 * pasted data-url can reach it. The client cannot see this failure, so the Article
 * Agent is where it is caught. */
export const MAX_BLOCK_BYTES = 64 * 1024
export const MAX_CHANGE_BYTES = 1024 * 1024

/** Shared, so the Agent and the in-memory store word these the same. */
export function blockTooLarge(id: string, bytes: number): Error {
	return new Error(
		`Block ${id} is ${bytes} bytes, over the ${MAX_BLOCK_BYTES}-byte limit for one Block.`,
	)
}

export function draftChangeTooLarge(bytes: number): Error {
	return new Error(
		`That save is ${bytes} bytes, over the ${MAX_CHANGE_BYTES}-byte limit for one write.`,
	)
}

/** Refuses a change no row store should be asked to write. Shared so the size
 * rule is stated once and the same sentence reaches the writer either way. */
export function checkChangeSize(change: DraftChange): void {
	let totalBytes = 0

	for (const block of change.blocks) {
		const blockBytes = JSON.stringify(block.json).length
		if (blockBytes > MAX_BLOCK_BYTES) throw blockTooLarge(block.id, blockBytes)
		totalBytes += blockBytes
	}

	if (totalBytes > MAX_CHANGE_BYTES) throw draftChangeTooLarge(totalBytes)
}
