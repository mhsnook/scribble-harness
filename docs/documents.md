# The document library

The writer uploads a scanned PDF, or a stack of page images such as screenshots, and the app
reads the text off each page with a vision model. The library lives at `/documents`, separate from the article index, and nothing in it
names an Article. Documents may become sources for an Article later. That relationship is not
built.

## Where things live

- **R2, bucket `scribble-documents`, binding `DOCUMENTS`:** the source PDF at
  `documents/{id}/source.pdf` when there is one, and one JPEG per page at
  `documents/{id}/pages/{n}`.
- **D1, `migrations/0002_documents.sql`:**
  - `document` holds one row per PDF.
  - `document_page` holds one row per page from the moment the page is opened. Each row has
    the page's key, its `position` in reading order, whether its image is stored yet, and
    the id of the scan the reader shows.
  - `document_scan` holds every scan of every page. A new scan never replaces an old one.

Create the bucket once before the first deploy:

```bash
pnpm exec wrangler r2 bucket create scribble-documents
```

## Adding a document

The writer picks one PDF, or any number of images. `planUpload` in
`src/client/documents/pages.ts` decides which, and refuses a mix of the two or more than one
PDF.

- **A PDF** keeps its filename as the title. `src/client/documents/render.ts` loads pdf.js on
  first use and draws each page as a JPEG with a long side of 2,000px.
- **Images** become pages in filename order, comparing numbers as numbers, so "page 2" comes
  before "page 10" and timestamped screenshots keep the order they were taken in. Each image
  is redrawn as a JPEG with a long side of at most 2,000px, so every page reaches a model in
  one format. The title is the name the images share, minus their numbering, and the writer
  can rename the document from its screen. No source PDF is stored.

`useUpload` in `src/client/documents/useDocuments.ts` then:

1. Opens the `document` row with the title and page count.
2. Stores the PDF, if there is one.
3. Draws and stores each page image, three at a time.

If the tab closes partway, the stored pages stay, and the reader marks the rest "no image".
The writer can add the missing ones back with **+ add pages**.

## Page keys and places

A page has two numbers:

- **Its key** (`page`) is what its image and scans are stored under. Keys follow upload
  order, and a page never changes key.
- **Its place** is where it sits in reading order, counted from 1. The reader, the page
  list, and the `?page=` search param all use places.

Reordering rewrites `position` only, so it never moves a file in R2 or a scan in D1.
`PUT /api/documents/:id/order` takes every key in the new order and refuses a list that
leaves a page out or names one twice.

## Reordering and adding pages

- **Reorder:** drag a page's grip in the page list, or focus the grip and use Space and the
  arrow keys. The order saves at once, and the page on screen follows its new place.
- **Add images to an open document:** drop them on the document screen, or use
  **+ add pages** under the page list. A dialog asks where they go: at the end, at the
  beginning, after page N, or before page N. `POST /api/documents/:id/pages` opens the new
  rows under new keys, then the client stores their images. A PDF dropped on a document is
  refused, because a document has at most one source PDF.
- **Drop onto the Documents list:** a dropped PDF or stack of images becomes a new document,
  the same as picking files.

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
