-- Drops the stored page count — docs/documents.md. Every page has a
-- document_page row since 0003, so the count is read from those rows rather
-- than kept in step by hand.

ALTER TABLE document DROP COLUMN page_count;
