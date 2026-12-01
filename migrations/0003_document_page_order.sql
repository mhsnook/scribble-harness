-- Page order, separate from the page number — docs/documents.md. `page` stays
-- the key a page's image and scans are stored under, so reordering only
-- rewrites `position`. Every page now has a row from the start, and `has_image`
-- says whether its image is stored yet.

ALTER TABLE document_page ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
ALTER TABLE document_page ADD COLUMN has_image INTEGER NOT NULL DEFAULT 1;

UPDATE document_page SET position = page;

INSERT INTO document_page (document_id, page, position, has_image)
WITH RECURSIVE pages (document_id, page, last) AS (
	SELECT id, 1, page_count FROM document WHERE page_count > 0
	UNION ALL
	SELECT document_id, page + 1, last FROM pages WHERE page < last
)
SELECT document_id, page, page, 0 FROM pages WHERE true
ON CONFLICT DO NOTHING;

CREATE INDEX document_page_position ON document_page (document_id, position);
