import { useSuspenseQuery } from '@tanstack/react-query'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { z } from 'zod'

import { Screen } from '../components/Frame'
import { Loading } from '../components/Loading'
import { ReadingView } from '../documents/ReadingView'
import { useDocumentRoom } from '../documents/sync'
import { documentEntryQuery } from '../documents/useDocuments'

/** One document as a single text, every page in reading order —
 * `docs/documents.md`. It reads the same room as the page-by-page reader, so
 * it needs no route of its own on the server. The page in view lives in the
 * URL, so a reload, or a switch back to the page-by-page reader, keeps the
 * writer's place. */
export const Route = createFileRoute('/documents/$documentId_/read')({
	component: ReadingRoute,
	validateSearch: z.object({
		page: z.coerce.number().int().positive().catch(1).default(1),
	}),
	loader: ({ context, params }) =>
		context.queryClient.ensureQueryData(documentEntryQuery(params.documentId)),
	pendingComponent: () => (
		<Screen>
			<Loading>Opening the document…</Loading>
		</Screen>
	),
})

function ReadingRoute() {
	const { documentId } = Route.useParams()

	// Keyed on the id, because the router keeps this component mounted when only
	// the id changes, and the search and scroll belong to one document.
	return <ReadingScreen documentId={documentId} key={documentId} />
}

function ReadingScreen({ documentId }: { documentId: string }) {
	const { page } = Route.useSearch()
	const navigate = useNavigate({ from: Route.fullPath })
	const { data: document } = useSuspenseQuery(documentEntryQuery(documentId))
	const room = useDocumentRoom(documentId)

	if (!room.ready) {
		return (
			<Screen>
				<Loading>Opening the document…</Loading>
			</Screen>
		)
	}

	return (
		<Screen>
			<ReadingView
				document={document}
				onPlace={(place) => void navigate({ search: { page: place }, replace: true })}
				pages={room.pages}
				place={Math.min(page, Math.max(1, room.pages.length))}
				scans={room}
			/>
		</Screen>
	)
}
