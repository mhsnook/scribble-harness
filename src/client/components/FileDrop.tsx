import { type DragEvent, type ReactNode, useRef, useState } from 'react'

import { cx } from '../lib/cx'

export interface FileDropProps {
	/** What dropping does, shown over the screen while files are held over it. */
	label: string
	onFiles: (files: File[]) => void
	disabled?: boolean
	children: ReactNode
	className?: string
}

/**
 * A screen that takes files dropped from outside the browser. It reacts only
 * to a drag carrying files, so dragging a page in the page list passes through.
 */
export function FileDrop({
	label,
	onFiles,
	disabled = false,
	children,
	className,
}: FileDropProps) {
	const [over, setOver] = useState(false)
	// Counts enters against leaves, because the browser fires a leave for the
	// parent each time the pointer crosses into one of its children.
	const depth = useRef(0)

	const carriesFiles = (event: DragEvent) =>
		!disabled && event.dataTransfer.types.includes('Files')

	return (
		<div
			className={cx('relative flex min-h-0 flex-auto flex-col', className)}
			onDragEnter={(event) => {
				if (!carriesFiles(event)) return
				event.preventDefault()
				depth.current += 1
				setOver(true)
			}}
			onDragLeave={(event) => {
				if (!carriesFiles(event)) return
				depth.current = Math.max(0, depth.current - 1)
				if (depth.current === 0) setOver(false)
			}}
			// Cancelling dragover is what makes the browser allow a drop here.
			onDragOver={(event) => {
				if (carriesFiles(event)) event.preventDefault()
			}}
			onDrop={(event) => {
				if (!carriesFiles(event)) return
				event.preventDefault()
				depth.current = 0
				setOver(false)
				const files = [...event.dataTransfer.files]
				if (files.length > 0) onFiles(files)
			}}
		>
			{children}
			{over ? (
				<div className="pointer-events-none absolute inset-2 z-20 flex items-center justify-center rounded-frame border-2 border-dashed border-green bg-surface/85">
					<p className="text-15 font-medium text-ink">{label}</p>
				</div>
			) : null}
		</div>
	)
}
