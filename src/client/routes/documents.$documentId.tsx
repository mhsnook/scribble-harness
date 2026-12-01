import { useSuspenseQuery } from '@tanstack/react-query'
import { createFileRoute, Outlet } from '@tanstack/react-router'
import { z } from 'zod'

import { Screen } from '../components/Frame'
import { Loading } from '../components/Loading'
import { OpenDocumentProvider } from '../documents/open'
import { useDocumentRoom } from '../documents/sync'
import { documentEntryQuery } from '../documents/useDocuments'

/** One document — `docs/documents.md`. Its name comes from the index; its
 * pages, scans and scan jobs come live from its Document Room. This route
 * reads both once for its two readers: page by page at `/documents/:id`, and
 * the full text at `/documents/:id/read`. The page the writer is on lives in
 * `?page=`, so a reload, a shared link, or a switch between the readers keeps
 * it. */
export const Route = createFileRoute('/documents/$documentId')({
	component: DocumentRoute,
	validateSearch: z.object({
		page: z.coerce.number().int().positive().catch(1).default(1),
	}),
	loader: ({ context, params }) =>
		context.queryClient.ensureQueryData(documentEntryQuery(params.documentId)),
	pendingComponent: OpeningDocument,
})

function OpeningDocument() {
	return (
		<Screen>
			<Loading>Opening the document…</Loading>
		</Screen>
	)
}

function DocumentRoute() {
	const { documentId } = Route.useParams()

	// Keyed on the id, because the router keeps this component mounted when only
	// the id changes, and everything under it belongs to one document.
	return <OpenedDocument documentId={documentId} key={documentId} />
}

function OpenedDocument({ documentId }: { documentId: string }) {
	const { page } = Route.useSearch()
	const { data: document } = useSuspenseQuery(documentEntryQuery(documentId))
	const room = useDocumentRoom(documentId)

	if (!room.ready) return <OpeningDocument />

	return (
		<Screen>
			<OpenDocumentProvider
				value={{
					document,
					room,
					place: Math.min(page, Math.max(1, room.pages.length)),
				}}
			>
				<Outlet />
			</OpenDocumentProvider>
		</Screen>
	)
}
