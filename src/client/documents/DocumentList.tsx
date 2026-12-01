import { Link } from '@tanstack/react-router'

import type { DocumentEntry } from '../../shared/document'
import { buttonClass } from '../components/Button'
import { GroupHeading } from '../components/Divider'
import { EmptySlot } from '../components/Field'
import { FrameBody } from '../components/Frame'
import { Notice } from '../components/Notice'
import { ProgressBar } from '../components/ProgressBar'
import { BackLink, TitleBar } from '../components/TitleBar'
import { shortDate } from '../lib/when'
import { pdfOrImageExtensions } from './pages'
import type { UploadProgress } from './useDocuments'

/** The document library: every PDF the writer has added, and the way to add one. */

export interface DocumentListProps {
	documents: readonly DocumentEntry[]
	progress: UploadProgress
	failure?: string | null
	/** One PDF, or images to take as pages in filename order. */
	onAdd: (files: File[]) => void
}

export function DocumentList({
	documents,
	progress,
	failure = null,
	onAdd,
}: DocumentListProps) {
	const busy = progress.phase !== 'idle'

	return (
		<>
			<TitleBar
				back={<BackLink to="/">Articles</BackLink>}
				title="Documents"
				actions={
					<label
						className={buttonClass({
							size: 'sm',
							variant: 'accent',
							className: busy ? 'pointer-events-none opacity-50' : 'cursor-pointer',
						})}
					>
						+ add document
						<input
							accept={pdfOrImageExtensions}
							className="sr-only"
							disabled={busy}
							multiple
							onChange={(event) => {
								const files = [...(event.target.files ?? [])]
								event.target.value = ''
								if (files.length > 0) onAdd(files)
							}}
							type="file"
						/>
					</label>
				}
			/>
			<FrameBody className="gap-6 overflow-y-auto p-4">
				{failure === null ? null : <Notice>{failure}</Notice>}
				{progress.phase === 'idle' ? null : <UploadStatus progress={progress} />}

				<div className="flex flex-col gap-1.5">
					<GroupHeading count={documents.length}>Library</GroupHeading>
					{documents.length === 0 ? (
						<EmptySlot className="min-h-[3.5rem]">
							No documents yet — add a PDF, or page images, and it appears in this list
						</EmptySlot>
					) : (
						<div className="-mx-2.5 flex flex-col">
							{documents.map((document) => (
								<Link
									className="flex items-baseline gap-3 rounded-md px-2.5 py-2 transition-colors hover:bg-hush"
									key={document.id}
									params={{ documentId: document.id }}
									to="/documents/$documentId"
								>
									<span className="min-w-0 flex-1 truncate text-14 text-ink">
										{document.title}
									</span>
									<span className="text-12 text-muted">
										{document.scannedCount} of {document.pageCount} pages scanned
									</span>
									<span className="label-meta w-20 text-right">
										{shortDate(document.createdAt)}
									</span>
								</Link>
							))}
						</div>
					)}
				</div>
			</FrameBody>
		</>
	)
}

function UploadStatus({
	progress,
}: {
	progress: Exclude<UploadProgress, { phase: 'idle' }>
}) {
	return (
		<div className="flex flex-col gap-2 rounded-md border border-rule bg-sunk p-3">
			<p className="text-13 text-ink">
				{progress.phase === 'reading'
					? `Opening ${progress.name}…`
					: `Storing page ${progress.done} of ${progress.total} from ${progress.name}…`}
			</p>
			<ProgressBar
				label="Pages stored"
				value={progress.phase === 'reading' ? 0 : progress.done / progress.total}
			/>
			<p className="text-12 text-faint">Keep this tab open until every page is stored.</p>
		</div>
	)
}
