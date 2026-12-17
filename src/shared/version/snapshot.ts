import type { BlockJson, BlockRow } from '../draft'
import type { Reference } from '../plan/schema'

/**
 * A snapshot — the in-memory value a Version is read into (`docs/revisions.md`).
 *
 * Plain objects rather than Maps, so a snapshot survives the JSON an RPC
 * answer travels as.
 */
export type Snapshot = {
	/** Block ids in reading order. */
	order: string[]
	/** Each Block's editor JSON, by Block id. Holds exactly the ids in `order`. */
	blocks: Record<string, BlockJson>
	/** The Plan's References, by Reference id. */
	references: Record<string, Reference>
}

/** The snapshot of a Draft as its table holds it. Sorts by `ord`, so the rows
 * may arrive in any order. */
export function snapshotFromBlocks(
	rows: readonly BlockRow[],
	references: readonly Reference[],
): Snapshot {
	const sorted = [...rows].sort((left, right) => left.ord - right.ord)

	return {
		order: sorted.map((row) => row.id),
		blocks: Object.fromEntries(sorted.map((row) => [row.id, row.json])),
		references: Object.fromEntries(
			references.map((reference) => [reference.id, reference]),
		),
	}
}

/** The rows that write a snapshot into a Draft table. `ord` is the position,
 * counted from 1, since a fractional index only has to say what follows what. */
export function snapshotToBlocks(snapshot: Snapshot): BlockRow[] {
	return snapshot.order.map((id, index) => ({
		id,
		ord: index + 1,
		json: snapshot.blocks[id],
	}))
}

/** A snapshot with nothing in it, for an Article with no Version yet. */
export function emptySnapshot(): Snapshot {
	return { order: [], blocks: {}, references: {} }
}

/**
 * JSON text with every object's keys sorted and a fixed two-space indent, ending in a
 * newline. Equal values give byte-equal text whatever order their keys were built in,
 * so that equal content hashes to an equal git blob.
 */
export function canonicalJson(value: unknown): string {
	return `${JSON.stringify(sortKeys(value), null, 2)}\n`
}

/** Whether two JSON values are equal, by their canonical text. */
export function sameJson(left: unknown, right: unknown): boolean {
	return canonicalJson(left) === canonicalJson(right)
}

function sortKeys(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(sortKeys)
	if (value === null || typeof value !== 'object') return value

	const entries = Object.entries(value as Record<string, unknown>)
		.filter(([, field]) => field !== undefined)
		.sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))

	return Object.fromEntries(entries.map(([key, field]) => [key, sortKeys(field)]))
}

/** The value a record holds under its own key. Guarded, because a Block id such as
 * `constructor` otherwise reads a prototype's property. */
export function own<T>(record: Record<string, T>, key: string): T | undefined {
	return Object.hasOwn(record, key) ? record[key] : undefined
}
