import { useSuspenseQuery } from '@tanstack/react-query'
import { createFileRoute, useNavigate } from '@tanstack/react-router'

import { Screen } from '../components/Frame'
import { Loading } from '../components/Loading'
import { DocumentList } from '../documents/DocumentList'
import { documentsQuery, useUpload } from '../documents/useDocuments'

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
	const navigate = useNavigate()

	return (
		<Screen>
			<DocumentList
				documents={data}
				failure={upload.failure}
				onAdd={async (files) => {
					const id = await upload.start(files)
					if (id !== null) {
						await navigate({ to: '/documents/$documentId', params: { documentId: id } })
					}
				}}
				progress={upload.progress}
			/>
		</Screen>
	)
}
