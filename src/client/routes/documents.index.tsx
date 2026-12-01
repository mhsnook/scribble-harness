import { useSuspenseQuery } from '@tanstack/react-query'
import { createFileRoute, useNavigate } from '@tanstack/react-router'

import { FileDrop } from '../components/FileDrop'
import { Screen } from '../components/Frame'
import { Loading } from '../components/Loading'
import { DocumentList } from '../documents/DocumentList'
import { useScanCounts } from '../documents/scanQueue'
import { documentsQuery, useRenameDocument, useUpload } from '../documents/useDocuments'

/** The document library — `docs/documents.md`. */
export const Route = createFileRoute('/documents/')({
	component: DocumentsRoute,
	loader: ({ context }) => context.queryClient.ensureQueryData(documentsQuery),
	pendingComponent: () => (
		<Screen>
			<Loading>Opening your documents…</Loading>
		</Screen>
	),
})

function DocumentsRoute() {
	const { data } = useSuspenseQuery(documentsQuery)
	const upload = useUpload()
	const renamer = useRenameDocument()
	const scanning = useScanCounts()
	const navigate = useNavigate()

	const add = async (files: File[]) => {
		const id = await upload.start(files)
		if (id !== null) {
			await navigate({ to: '/documents/$documentId', params: { documentId: id } })
		}
	}

	return (
		<Screen>
			<FileDrop
				disabled={upload.progress.phase !== 'idle'}
				label="Drop a PDF, or page images, to add a document"
				onFiles={add}
			>
				<DocumentList
					documents={data}
					failure={upload.failure ?? renamer.failure}
					onAdd={add}
					onRename={renamer.rename}
					scanning={scanning}
					progress={upload.progress}
				/>
			</FileDrop>
		</Screen>
	)
}
