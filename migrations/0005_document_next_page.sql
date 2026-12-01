-- The key the next new page takes — docs/documents.md. Keys come from this
-- counter rather than from the highest key in use, so a deleted page's key is
-- never handed out again; the image route tells browsers to cache a page's
-- image by its key forever.

ALTER TABLE document ADD COLUMN next_page INTEGER NOT NULL DEFAULT 1;

UPDATE document
SET next_page = COALESCE((SELECT MAX(page) FROM document_page p WHERE p.document_id = document.id), 0) + 1;
