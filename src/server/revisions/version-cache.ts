import type { Files } from '../versions/store'

/**
 * A read-through cache of each Version's files in the Article Agent's SQLite, keyed
 * by commit oid. Reading a Version from Artifacts costs one binding call per file, and
 * a commit never changes, so a cached copy cannot go stale. Artifacts stays the
 * source of truth, so a missing or incomplete entry is read from there again.
 */

/** Characters per row. A character is at most four bytes of UTF-8, so a part stays
 * under 1 MiB, because a Durable Object refuses a row over 2 MB. */
export const PART_CHARS = 256 * 1024

/** Splits text into parts of at most `size` characters without cutting a surrogate
 * pair, because SQLite stores each part as UTF-8 and half a pair does not survive
 * that. */
export function splitText(text: string, size: number): string[] {
	const parts: string[] = []
	let start = 0
	while (start < text.length) {
		let end = Math.min(start + size, text.length)
		if (end < text.length && isHighSurrogate(text.charCodeAt(end - 1))) end -= 1
		parts.push(text.slice(start, end))
		start = end
	}
	return parts.length === 0 ? [''] : parts
}

function isHighSurrogate(code: number): boolean {
	return code >= 0xd800 && code <= 0xdbff
}

export function cacheFiles(sql: SqlStorage, oid: string, files: Files): void {
	const parts = splitText(JSON.stringify(files), PART_CHARS)
	// Deleted first, so that a fill after a partial loss leaves one whole copy.
	sql.exec(`DELETE FROM version_files WHERE oid = ?`, oid)
	parts.forEach((text, part) => {
		sql.exec(
			`INSERT INTO version_files (oid, part, parts, text) VALUES (?, ?, ?, ?)`,
			oid,
			part,
			parts.length,
			text,
		)
	})
}

/** The cached files, or null when the entry is missing or lacks a part. */
export function cachedFiles(sql: SqlStorage, oid: string): Files | null {
	const rows = sql
		.exec<{ part: number; parts: number; text: string }>(
			`SELECT part, parts, text FROM version_files WHERE oid = ? ORDER BY part`,
			oid,
		)
		.toArray()
	if (rows.length === 0) return null
	if (rows.some((row, index) => row.part !== index || row.parts !== rows.length)) {
		return null
	}

	return JSON.parse(rows.map((row) => row.text).join('')) as Files
}
