import { useSuspenseQuery } from '@tanstack/react-query'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { z } from 'zod'

import { Button } from '../components/Button'
import { Dialog } from '../components/Dialog'
import { Screen } from '../components/Frame'
import { Loading } from '../components/Loading'
import { DocumentView } from '../documents/DocumentView'
import { useDocumentRoom } from '../documents/sync'
import {
	documentEntryQuery,
	useAddPages,
	useDeleteDocument,
	useDeletePage,
	useEditPage,
	useFillPage,
	useMovePage,
	useRenameDocument,
	useScanRequests,
} from '../documents/useDocuments'
import { failureText } from '../lib/failure'

/** One document, read page by page — `docs/documents.md`. Its name comes from
 * the index; its pages, scans and scan jobs come live from its Document Room.
 * The place of the page on screen lives in the URL, so a reload or a shared
 * link opens the same page. */
export const Route = createFileRoute('/documents/$documentId')({
	component: DocumentRoute,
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

function DocumentRoute() {
	const { documentId } = Route.useParams()

	// Keyed on the id, because the router keeps this component mounted when only
	// the id changes, and the page selection belongs to one document.
	return <DocumentScreen documentId={documentId} key={documentId} />
}

function DocumentScreen({ documentId }: { documentId: string }) {
	const { page } = Route.useSearch()
	const navigate = useNavigate({ from: Route.fullPath })
	const { data: document } = useSuspenseQuery(documentEntryQuery(documentId))
	const room = useDocumentRoom(documentId)
	const scanner = useScanRequests(documentId)
	const pageEditor = useEditPage(documentId)
	const renamer = useRenameDocument()
	const pageDeleter = useDeletePage(documentId)
	const mover = useMovePage(documentId)
	const adding = useAddPages(documentId)
	const filler = useFillPage(documentId)
	const deleted = useDeleteDocument()
	const [confirming, setConfirming] = useState(false)

	// Shows a dropped page in its new place while the move is out, and the room's
	// order once it lands.
	const pages =
		mover.pending === null
			? room.pages
			: mover.pending.flatMap((key) => room.pages.find((one) => one.page === key) ?? [])
	const place = Math.min(page, Math.max(1, pages.length))

	if (!room.ready) {
		return (
			<Screen>
				<Loading>Opening the document…</Loading>
			</Screen>
		)
	}

	return (
		<Screen>
			<DocumentView
				adding={adding}
				document={document}
				failure={
					scanner.failure ??
					pageEditor.failure ??
					renamer.failure ??
					mover.failure ??
					filler.failure ??
					pageDeleter.failure
				}
				onChoose={pageEditor.choose}
				onName={pageEditor.name}
				onDelete={() => setConfirming(true)}
				onDeletePage={pageDeleter.remove}
				onRename={(title) => renamer.rename(documentId, title)}
				onPlace={(next) =>
					void navigate({
						search: (held) => {
							const wanted = typeof next === 'function' ? next(held.page ?? 1) : next
							return { page: Math.min(Math.max(1, wanted), pages.length) }
						},
						replace: true,
					})
				}
				filling={filler.filling}
				onFill={filler.fill}
				onMove={mover.move}
				pages={pages}
				place={place}
				scans={{ ...room, add: scanner.add, stop: scanner.stop }}
			/>
			<Dialog
				actions={
					<>
						<Button onClick={() => setConfirming(false)} size="sm" variant="quiet">
							keep it
						</Button>
						<Button
							disabled={deleted.isPending}
							onClick={() =>
								deleted.mutate(documentId, {
									onSuccess: () => void navigate({ to: '/documents' }),
								})
							}
							size="sm"
							variant="accent"
						>
							delete document
						</Button>
					</>
				}
				onClose={() => setConfirming(false)}
				open={confirming}
				subtitle={failureText("That document didn't delete.", deleted.error)}
				title={`Delete ${document.title}?`}
			>
				<p className="text-13 text-muted">
					This deletes the PDF, every page image, and every scan. It can't be undone.
				</p>
			</Dialog>
		</Screen>
	)
}
