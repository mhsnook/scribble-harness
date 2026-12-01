-- Moves each document's pages and scans into its Document Room — docs/documents.md.
-- D1 keeps one index row per document, with counts its room writes. The writer
-- agreed to re-add the documents that existed before rooms, so they are cleared
-- rather than copied; their R2 objects are left behind.

DELETE FROM document;
DROP TABLE document_scan;
DROP TABLE document_page;

ALTER TABLE document DROP COLUMN next_page;
ALTER TABLE document ADD COLUMN page_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE document ADD COLUMN scanned_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE document ADD COLUMN scanning_count INTEGER NOT NULL DEFAULT 0;
