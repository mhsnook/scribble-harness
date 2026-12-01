import { useSuspenseQuery } from '@tanstack/react-query'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { z } from 'zod'

import { Button } from '../components/Button'
import { Dialog } from '../components/Dialog'
import { Screen } from '../components/Frame'
import { Loading } from '../components/Loading'
import { DocumentView } from '../documents/DocumentView'
import {
	documentQuery,
	useAddPages,
	useChooseScan,
	useDeleteDocument,
	useDeletePage,
	useFillPage,
	useRenameDocument,
	useReorderPages,
	useScanQueue,
} from '../documents/useDocuments'
import { failureText } from '../lib/failure'

/** One document, read page by page — `docs/documents.md`. The place of the page
 * on screen lives in the URL, so a reload or a shared link opens the same page. */
export const Route = createFileRoute('/documents/$documentId')({
	component: DocumentRoute,
	validateSearch: z.object({
		page: z.coerce.number().int().positive().catch(1).default(1),
	}),
	loader: ({ context, params }) =>
		context.queryClient.ensureQueryData(documentQuery(params.documentId)),
	pendingComponent: () => (
		<Screen>
			<Loading>Opening the document…</Loading>
		</Screen>
	),
})

function DocumentRoute() {
	const { documentId } = Route.useParams()

	// Keyed on the id, because the router keeps this component mounted when only
	// the id changes, and the scan queue and selection belong to one document.
	return <DocumentScreen documentId={documentId} key={documentId} />
}

function DocumentScreen({ documentId }: { documentId: string }) {
	const { page } = Route.useSearch()
	const navigate = useNavigate({ from: Route.fullPath })
	const { data } = useSuspenseQuery(documentQuery(documentId))
	const queue = useScanQueue(documentId)
	const chooser = useChooseScan(documentId)
	const renamer = useRenameDocument()
	const pageDeleter = useDeletePage(documentId)
	const reorderer = useReorderPages(documentId)
	const adding = useAddPages(documentId)
	const filler = useFillPage(documentId)
	const deleted = useDeleteDocument()
	const [confirming, setConfirming] = useState(false)

	const place = Math.min(page, Math.max(1, data.pages.length))

	return (
		<Screen>
			<DocumentView
				adding={adding}
				detail={data}
				failure={
					chooser.failure ??
					renamer.failure ??
					reorderer.failure ??
					filler.failure ??
					pageDeleter.failure
				}
				onChoose={chooser.choose}
				onDelete={() => setConfirming(true)}
				onDeletePage={pageDeleter.remove}
				onRename={(title) => renamer.rename(documentId, title)}
				onPlace={(next) =>
					void navigate({
						search: (held) => {
							const wanted = typeof next === 'function' ? next(held.page ?? 1) : next
							return { page: Math.min(Math.max(1, wanted), data.pages.length) }
						},
						replace: true,
					})
				}
				filling={filler.filling}
				onFill={filler.fill}
				onReorder={reorderer.reorder}
				place={place}
				queue={queue}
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
				title={`Delete ${data.document.title}?`}
			>
				<p className="text-13 text-muted">
					This deletes the PDF, every page image, and every scan. It can't be undone.
				</p>
			</Dialog>
		</Screen>
	)
}
