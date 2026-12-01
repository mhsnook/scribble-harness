# The document library

The writer uploads a scanned PDF, or a stack of page images such as screenshots, and the app
reads the text off each page with a vision model. The library lives at `/documents`, separate
from the article index, and nothing in it names an Article. Documents may become sources for
an Article later. That relationship is not built.

## Where things live

- **D1, the `document` table:** one index row per document, which the library list reads:
  its title, timestamps, and its page, scanned and scanning counts. The document's room is
  the only writer of the counts, the way an Article Agent copies its title to the article
  index.
- **A Document Room per document** (`src/server/documents/room.ts`): a Durable Object that
  holds the document's pages, scans and scan jobs, and serves them as the `page`, `scan` and
  `scan_job` party-db collections (`src/shared/document-sync.ts`, `docs/sync.md`). The
  room's id is the document's id.
- **R2, bucket `scribble-documents`, binding `DOCUMENTS`:** one image per page at
  `documents/{id}/pages/{key}`, and the source PDF at `documents/{id}/source.pdf` when
  there is one. Nothing reads the PDF back yet; it is kept for a later viewer or export.

Create the bucket once before the first deploy:

```bash
pnpm exec wrangler r2 bucket create scribble-documents
```

`migrations/0006_document_rooms.sql` moved pages and scans out of D1 into rooms and cleared
the documents that existed before rooms, rather than copying them, because the writer chose to
add them again.

## Reading and writing a room

The document screen reads the room live over its party-db socket, through `useDocumentRoom`
in `src/client/documents/sync.ts`. Every open tab sees the same pages, scans and progress, and
a reload picks up where the room is.

The room takes no client collection writes, because every change has a side effect in R2 or
D1. A change goes through a Worker route in `src/server/documents/routes.ts`, which calls the
room by RPC; the room commits the change, and the sync carries it to every tab. Those routes
answer with no body.

## Adding a document

The writer picks one PDF, or any number of images in JPEG, GIF, PNG, WebP, AVIF, BMP, HEIC
or HEIF. `planUpload` in `src/client/documents/pages.ts` decides which, and refuses a mix of
the two, more than one PDF, or any other format. It reads a file's extension as well as its
MIME type, because some apps and drag sources hand over a file with an empty type.

- **A PDF** keeps its filename as the title. `src/client/documents/render.ts` loads pdf.js on
  first use and draws each page as a JPEG with a long side of 2,000px.
- **Images** become pages in filename order, comparing numbers as numbers, so "page 2" comes
  before "page 10" and timestamped screenshots keep the order they were taken in. Each image
  is redrawn as a JPEG with a long side of at most 2,000px, so every page reaches a model in
  one format. A HEIC or HEIF photo is decoded by `heic-to`, which loads on first use like
  pdf.js, because Chrome and Firefox cannot draw those formats. A stack whose names share nothing is called "6 images, 1 dec", and the writer
  renames a document with the pencil beside its name, on its screen or in the list.

`useUpload` in `src/client/documents/useDocuments.ts` then:

1. Opens the index row, and the room opens one page per image or PDF page.
2. Stores the PDF, if there is one.
3. Draws and stores each page image, three at a time.

If the tab closes partway, the stored pages stay, and a page with no image offers "Choose an
image for page N".

## Page keys, places and names

A page has two numbers and an optional name:

- **Its key** (`page`) is what its image, scans and scan job are stored under. Keys come from
  the room's `next_page` counter, so a page never changes key and a deleted page's key is
  never handed out again. The image route tells browsers to cache a page's image by its key
  forever, so a reused key would show the deleted image.
- **Its place** is where it sits in reading order, counted from 1. Both screens, the page
  list, and the `?page=` search param all use places. `position` is a REAL, so a page moves
  or new pages arrive between two others without renumbering the rest, and deleting a page
  leaves a gap that nothing reads.
- **Its name** (`label`) is the writer's, such as "diagrams". The page list shows
  "3. diagrams" for a named page and "3" otherwise.

Every route takes keys. A move names the page and the page it now follows
(`POST /api/documents/:id/move`), and adding pages names the page they follow
(`POST /api/documents/:id/pages`), so a tab holding an old order still points at the page the
writer meant.

## Changing pages

- **Reorder:** drag a page's grip in the page list, or focus the grip and use Space and the
  arrow keys. The list shows the move at once and the room's order takes over when it lands,
  and the page on screen follows its new place.
- **Add images to an open document:** drop them on the document screen, or use
  **+ add pages** under the page list. A dialog asks where they go: at the end, at the
  beginning, after page N, or before page N, and turns that place into the key of the page
  the new ones follow. A PDF dropped on a document is refused, because a document has at
  most one source PDF.
- **Fill a blank page:** the upload route stores one image per key and refuses a second, so
  the image route can tell browsers to cache it forever.
- **Name a page:** the pencil beside "Page N" in its header. An empty name clears it.
- **Delete a page:** "delete page" in the page's header takes the page, its image, its scans
  and its job out. "delete document", under the page list, deletes the whole document.
- **Drop onto the Documents list:** a dropped PDF or stack of images becomes a new document,
  the same as picking files.

## Scanning

The writer asks for pages to be scanned (`POST /api/documents/:id/scans`), and the room queues
one `scan_job` per page that has an image, skipping any already queued or running. The room
runs its queue off a Durable Object alarm, two scans at a time, so a batch keeps going when the
writer leaves the screen, reloads, or closes the tab. A job that succeeds is deleted in the
same commit that adds its scan; a job that fails stays, marked `failed` with a sentence, until
the page is scanned again. A job that reads `running` when the room wakes was cut off by a
restart, so it goes back in the queue.

`src/server/llm/vision.ts` sends the page image as a base64 data URI with one transcription
instruction, through the same AI Gateway as the text model. It is the only place a vision
model is named, as `docs/llm.md` describes. Every engine runs with its reasoning off, because a
transcription has nothing to reason about, and a reasoning model can spend its whole output
budget thinking and answer with no text. Each model takes the switch its own way: Moondream's
`reasoning: false`, Gemma's `enable_thinking: false`, Kimi's `thinking: false`. The output
ceiling is set high, at Moondream's documented maximum of 28,672 tokens and at 32,768 for the
others.

Each scan records what the model reported: tokens in and out, the reasoning tokens among the
output, and why the model stopped (`finish_reason`). When a scan comes back empty, the scan text
says why: a model that stopped at its token ceiling "ran out of room"; one that stopped on its
own "found no text", and a sharper or larger image may help.

When a scan fails, the edit screen shows a fixed sentence and the room logs the reason. The reason
stays off the screen, because a binding error can carry a redirect chain with sign-in tokens
in it.

The labels and prices the client shows are in `ENGINES` in `src/shared/document.ts`, and the
model ids are in `src/server/llm/vision.ts`:

| Engine        | Model id                            | Input / output, per M tokens |
| ------------- | ----------------------------------- | ---------------------------- |
| Gemma 4 26B   | `@cf/google/gemma-4-26b-a4b-it`     | $0.10 / $0.30 (default)      |
| Moondream 3.1 | `@cf/moondream/moondream3.1-9B-A2B` | $0.30 / $1.00                |
| Kimi K2.6     | `@cf/moonshotai/kimi-k2.6`          | $0.95 / $4.00                |

The writer picks the engine from the arrow joined to a page's scan button, and the pick also
sets the engine the title bar's batch scans use. The menu shows a cost per 100 pages, averaged from this document's measured scans,
or from a guess of 2,000 tokens in and 800 out when an engine has none.

## Choosing a scan

The first scan of a page becomes the shown one. Later scans leave that choice alone, and the
writer picks another from the chips above the text. `PATCH /api/documents/:id/pages/:page`
saves the choice, and the page's name.

A writer-edited or model-cleaned version of a page would be one more `scan` row with its own
`engine` value, so the chooser and the shown-scan rule would need no change.

## Read and edit

A document has two screens. **read** is for reading the text. **edit** is for working on the
document: scanning, ordering, naming, adding and deleting pages.

`/documents/:id/read` shows every page's shown scan in reading order, one scrollable page,
each page after its marker ("3. diagrams", or "3"). It leaves out a page with no text, in the
page index and in the text, unless the page is waiting or being scanned, when its marker
shows with a pulsing dot. Scan failures, and pages with no image or no scan, show only under
edit. `readablePages` in `src/client/documents/PageState.tsx` decides which pages the read
screen shows.

The page index on the left marks the page in view, and picking a page scrolls the text to
it. The panel on the right shows the image of the page in view; **page image** in the title
bar shows or hides it, and the browser remembers the choice. Clicking the panel's image, or
the image button on a page's marker, opens the image large in a dialog.

The two screens are children of the `/documents/$documentId` route, which reads the index row
and opens the room once for both and hands them down through `useOpenDocument`
(`src/client/documents/open.ts`). The read screen has no server route of its own. **read**
and **edit** in the title bar switch between the screens and keep the page the writer is on,
because both hold it in the parent's `?page=`. The read screen writes the page in view to
`?page=` once scrolling settles, and opens at the first page it shows at or after `?page=`.

The browser's own find searches the whole text, because every page is drawn, including the
pages scrolled out of view. A list that draws only the pages on screen would hide the rest
from it. To open the page a match is on, click the marker above it.

## Not built yet

- Scanning a page in parts (halves or columns), joined afterwards, for pages a model reads
  poorly whole.
- A text-model cleanup pass over a scan, kept as one more scan of the page.
- Search across every document's scanned text. Within one document, the browser's own find
  searches the reading view.
- A text-model pass that joins sentences across pages and marks chapter breaks.
