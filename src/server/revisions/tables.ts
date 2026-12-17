/**
 * The Article Agent's tables for Versions, Revisions and Comments —
 * `docs/revisions.md`. `onStart` runs this on every wake, so every statement is
 * `IF NOT EXISTS` (`docs/sync.md`, "Migrations").
 */
export function createRevisionTables(sql: SqlStorage): void {
	// One row per Version, keyed by its commit. The columns match
	// `versionRowSchema`, since party-db serves this table as the `version`
	// collection.
	sql.exec(`
		CREATE TABLE IF NOT EXISTS version (
			seq INTEGER PRIMARY KEY AUTOINCREMENT,
			oid TEXT NOT NULL UNIQUE,
			revision_id TEXT,
			message TEXT NOT NULL,
			author TEXT NOT NULL,
			parent_oids TEXT NOT NULL,
			accepted_revision_id TEXT,
			created_at INTEGER NOT NULL
		)
	`)
	sql.exec(`CREATE INDEX IF NOT EXISTS version_by_revision ON version (revision_id, seq)`)

	sql.exec(`
		CREATE TABLE IF NOT EXISTS revision (
			seq INTEGER PRIMARY KEY AUTOINCREMENT,
			id TEXT NOT NULL UNIQUE,
			title TEXT NOT NULL,
			description TEXT,
			author TEXT NOT NULL,
			state TEXT NOT NULL,
			base_oid TEXT NOT NULL,
			head_oid TEXT,
			merged_oid TEXT,
			created_at INTEGER NOT NULL,
			updated_at INTEGER NOT NULL,
			submitted_at INTEGER,
			decided_at INTEGER,
			decided_by TEXT
		)
	`)

	sql.exec(`
		CREATE TABLE IF NOT EXISTS comment (
			seq INTEGER PRIMARY KEY AUTOINCREMENT,
			id TEXT NOT NULL UNIQUE,
			revision_id TEXT NOT NULL,
			type TEXT NOT NULL,
			anchor TEXT NOT NULL,
			body TEXT NOT NULL,
			author TEXT NOT NULL,
			state TEXT NOT NULL,
			parent_id TEXT,
			reference_id TEXT,
			version_oid TEXT NOT NULL,
			created_at INTEGER NOT NULL,
			resolved_at INTEGER,
			resolved_by TEXT
		)
	`)
	sql.exec(`CREATE INDEX IF NOT EXISTS comment_by_revision ON comment (revision_id, seq)`)

	// A Revision's own copy of the Draft, in the shape of the `block` table. Not
	// synced, because it is read and written over RPC, as the Draft is.
	sql.exec(`
		CREATE TABLE IF NOT EXISTS revision_block (
			revision_id TEXT NOT NULL,
			id TEXT NOT NULL,
			ord REAL NOT NULL,
			json TEXT NOT NULL,
			updated_at INTEGER NOT NULL,
			PRIMARY KEY (revision_id, id)
		)
	`)

	// One row per Accept whose merge is written into the `block` table, recorded in
	// the transaction that writes it, so a reader of `block` can tell which Accepts
	// its Blocks include.
	sql.exec(`
		CREATE TABLE IF NOT EXISTS landed_merge (
			oid TEXT PRIMARY KEY,
			landed_at INTEGER NOT NULL
		)
	`)

	// The files of a Version the Article Agent has written or read, so that
	// reading it again costs no Artifacts call. See `version-cache.ts`.
	sql.exec(`
		CREATE TABLE IF NOT EXISTS version_files (
			oid TEXT NOT NULL,
			part INTEGER NOT NULL,
			parts INTEGER NOT NULL,
			text TEXT NOT NULL,
			PRIMARY KEY (oid, part)
		)
	`)
}
