import { createFileRoute, useNavigate } from '@tanstack/react-router'

import { useOpenDocument } from '../documents/open'
import { ReadingView } from '../documents/ReadingView'

/** The document as one text, every page in reading order. */
export const Route = createFileRoute('/documents/$documentId/read')({
	component: ReadingRoute,
})

function ReadingRoute() {
	const { document, room, place } = useOpenDocument()
	const navigate = useNavigate({ from: Route.fullPath })

	return (
		<ReadingView
			document={document}
			onPlace={(next) =>
				void navigate({ search: { page: next }, replace: true, resetScroll: false })
			}
			pages={room.pages}
			place={place}
			scans={room}
		/>
	)
}
