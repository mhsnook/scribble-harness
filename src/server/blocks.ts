import type { BlockJson, BlockRow } from '../shared/draft'

/**
 * The Article Agent's `block` table, read and written by the Draft's own RPC calls
 * and by an Accept landing — `docs/draft.md`, `docs/revisions.md`.
 */

/** One Block row as SQLite returns it. `exec` asserts the row type rather than
 * checking it, and every writer parses a Block before writing it, so the columns
 * are stated as what was parsed. `revision_block` has the same columns. */
export type BlockDbRow = {
	id: string
	ord: number
	json: string
	updated_at: number
}

export function toBlock(row: BlockDbRow): BlockRow {
	return { id: row.id, ord: row.ord, json: JSON.parse(row.json) as BlockJson }
}

/** The whole Draft, in reading order. */
export function readDraftBlocks(sql: SqlStorage): BlockRow[] {
	return (
		sql.exec(`SELECT * FROM block ORDER BY ord`).toArray() as unknown as BlockDbRow[]
	).map(toBlock)
}

/** Writes one Block, replacing the row under its id if there is one. */
export function putDraftBlock(sql: SqlStorage, block: BlockRow, savedAt: number): void {
	sql.exec(
		`INSERT INTO block (id, ord, json, updated_at) VALUES (?, ?, ?, ?)
		ON CONFLICT (id) DO UPDATE SET
			ord = excluded.ord,
			json = excluded.json,
			updated_at = excluded.updated_at`,
		block.id,
		block.ord,
		JSON.stringify(block.json),
		savedAt,
	)
}
