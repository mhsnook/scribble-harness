-- The document library — docs/documents.md. Page images and the source PDF live
-- in R2 under documents/{id}/; these tables hold what the reader lists.

CREATE TABLE document (
	id TEXT PRIMARY KEY,
	title TEXT NOT NULL,
	page_count INTEGER NOT NULL,
	created_at INTEGER NOT NULL,
	updated_at INTEGER NOT NULL
);

CREATE INDEX document_updated_at ON document (updated_at DESC);

-- A row appears when the page's image is stored, so a page with no row has no
-- image yet.
CREATE TABLE document_page (
	document_id TEXT NOT NULL REFERENCES document (id) ON DELETE CASCADE,
	page INTEGER NOT NULL,
	chosen_scan_id TEXT,
	PRIMARY KEY (document_id, page)
);

-- Every scan is kept, so the writer can compare engines on one page and choose.
CREATE TABLE document_scan (
	id TEXT PRIMARY KEY,
	document_id TEXT NOT NULL REFERENCES document (id) ON DELETE CASCADE,
	page INTEGER NOT NULL,
	engine TEXT NOT NULL,
	text TEXT NOT NULL,
	input_tokens INTEGER,
	output_tokens INTEGER,
	created_at INTEGER NOT NULL
);

CREATE INDEX document_scan_page ON document_scan (document_id, page, created_at);
