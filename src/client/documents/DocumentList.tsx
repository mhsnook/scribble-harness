import { Link } from '@tanstack/react-router'
import { useState } from 'react'

import type { DocumentEntry } from '../../shared/document'
import { buttonClass } from '../components/Button'
import { GroupHeading } from '../components/Divider'
import { EmptySlot } from '../components/Field'
import { FilePick } from '../components/FilePick'
import { FrameBody } from '../components/Frame'
import { Notice } from '../components/Notice'
import { ProgressBar } from '../components/ProgressBar'
import { BackLink, TitleBar } from '../components/TitleBar'
import { cx } from '../lib/cx'
import { dateAndTime } from '../lib/when'
import { pdfOrImageExtensions } from './pages'
import { RenameButton, RenameField } from './RenameField'
import type { UploadProgress } from './useDocuments'

/** The document library: every PDF the writer has added, and the way to add one. */

export interface DocumentListProps {
	documents: readonly DocumentEntry[]
	progress: UploadProgress
	failure?: string | null
	/** One PDF, or images to take as pages in filename order. */
	onAdd: (files: File[]) => void
	onRename: (id: string, title: string) => void
	/** Pages waiting or running, by document id, for documents with a batch going. */
	scanning?: ReadonlyMap<string, number>
}

export function DocumentList({
	documents,
	progress,
	failure = null,
	onAdd,
	onRename,
	scanning = new Map(),
}: DocumentListProps) {
	const busy = progress.phase !== 'idle'

	return (
		<>
			<TitleBar
				back={<BackLink to="/">Articles</BackLink>}
				title="Documents"
				actions={
					<FilePick
						accept={pdfOrImageExtensions}
						className={buttonClass({
							size: 'sm',
							variant: 'accent',
							className: busy ? 'pointer-events-none opacity-50' : 'cursor-pointer',
						})}
						disabled={busy}
						multiple
						onFiles={onAdd}
					>
						+ add document
					</FilePick>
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
							<div className={cx(columns, 'label-meta pb-1')}>
								<span>Name</span>
								<span>Pages</span>
								<span>Created</span>
							</div>
							{documents.map((document) => (
								<DocumentRow
									document={document}
									key={document.id}
									onRename={(title) => onRename(document.id, title)}
									scanning={scanning.get(document.id) ?? 0}
								/>
							))}
						</div>
					)}
				</div>
			</FrameBody>
		</>
	)
}

/** Name, pages, and when the document was added, so the headings line up with
 * every row. */
const columns = 'grid grid-cols-[minmax(0,1fr)_11rem_8rem] items-baseline gap-3 px-2.5'

/**
 * One document. The whole row opens it, through a link stretched over the row,
 * and the pencil sits above that link so it can rename instead.
 */
function DocumentRow({
	document,
	onRename,
	scanning,
}: {
	document: DocumentEntry
	onRename: (title: string) => void
	scanning: number
}) {
	const [editing, setEditing] = useState(false)

	return (
		<div
			className={cx(
				columns,
				'group relative rounded-md py-2 transition-colors',
				!editing && 'hover:bg-hush',
			)}
		>
			{editing ? (
				<RenameField
					className="relative z-10"
					onDone={(title) => {
						setEditing(false)
						if (title !== null) onRename(title)
					}}
					title={document.title}
				/>
			) : (
				<span className="flex min-w-0 items-baseline gap-1.5">
					<Link
						className="truncate text-14 text-ink after:absolute after:inset-0"
						params={{ documentId: document.id }}
						to="/documents/$documentId"
					>
						{document.title}
					</Link>
					<RenameButton
						className="relative z-10 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
						onClick={() => setEditing(true)}
						title={document.title}
					/>
				</span>
			)}
			<span className="text-12 text-muted">
				{document.scannedCount} of {document.pageCount} scanned
				{scanning === 0 ? null : (
					<span className="text-faint"> · scanning {scanning}</span>
				)}
			</span>
			<span className="text-12 text-muted">{dateAndTime(document.createdAt)}</span>
		</div>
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
