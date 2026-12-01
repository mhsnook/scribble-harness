# The document library

The writer uploads a scanned PDF, and the app reads the text off each page with a vision
model. The library lives at `/documents`, separate from the article index, and nothing in it
names an Article. Documents may become sources for an Article later. That relationship is not
built.

## Where things live

- **R2, bucket `scribble-documents`, binding `DOCUMENTS`:** the source PDF at
  `documents/{id}/source.pdf`, and one JPEG per page at `documents/{id}/pages/{n}`.
- **D1, `migrations/0002_documents.sql`:**
  - `document` holds one row per PDF.
  - `document_page` holds one row per page whose image is stored, and the id of the scan
    the reader shows.
  - `document_scan` holds every scan of every page. A new scan never replaces an old one.

Create the bucket once before the first deploy:

```bash
pnpm exec wrangler r2 bucket create scribble-documents
```

## Adding a document

The browser does the PDF work, because a Worker has no canvas to draw a page on.
`src/client/documents/render.ts` loads pdf.js on first use and draws each page as a JPEG
with a long side of 2,000px. `useUpload` in `src/client/documents/useDocuments.ts` then:

1. Opens the `document` row with the title and page count.
2. Stores the PDF.
3. Draws and stores each page image, three at a time.

If the tab closes partway, the stored pages stay, and the reader marks the rest "no image".

## Scanning

`POST /api/documents/:id/pages/:page/scans` runs the model inside the request and stores the
result. A batch is the client calling it once per page, two at a time, from `useScanQueue`.
Closing the tab stops the batch after the scans in flight.

`src/server/documents/scan.ts` sends the page image as a base64 data URI with one
transcription instruction. Moondream takes its own `task: 'query'` input, with `reasoning`
off because the trace is billed as output. The other engines take chat messages.

The engines and their prices are in `ENGINES` in `src/shared/document.ts`:

| Engine        | Model id                            | Input / output, per M tokens |
| ------------- | ----------------------------------- | ---------------------------- |
| Moondream 3.1 | `@cf/moondream/moondream3.1-9B-A2B` | $0.30 / $1.00 (default)      |
| Gemma 4 26B   | `@cf/google/gemma-4-26b-a4b-it`     | $0.10 / $0.30                |
| Kimi K2.6     | `@cf/moonshotai/kimi-k2.6`          | $0.95 / $4.00                |

Each scan stores the token counts the model reported. The engine picker shows a cost per 100
pages, averaged from this document's measured scans, or from a guess of 2,000 tokens in and
800 out when an engine has none.

## Choosing a scan

The first scan of a page becomes the shown one. Later scans leave that choice alone, and the
writer picks another from the chips above the text. `PATCH /api/documents/:id/pages/:page`
saves the choice.

A writer-edited version of a page would be one more row in `document_scan`, with its own
`engine` value, so the chooser and the shown-scan rule would need no change.

## Not built yet

- Search over the scanned text (D1 FTS5 is the likely first step).
- A text-model pass that joins sentences across pages and marks chapter breaks.
- Scanning that keeps going after the tab closes (Workflows or Queues).
