import type { ReactNode } from 'react'

export interface FilePickProps {
	/** For the input's `accept`. */
	accept: string
	multiple?: boolean
	disabled?: boolean
	onFiles: (files: File[]) => void
	/** The visible label, which is what the writer clicks. */
	children: ReactNode
	className?: string
}

/**
 * A label that opens the file picker. The input is visually hidden rather
 * than removed, so the label stays a real control for keyboards and screen
 * readers.
 */
export function FilePick({
	accept,
	multiple = false,
	disabled = false,
	onFiles,
	children,
	className,
}: FilePickProps) {
	return (
		<label className={className}>
			{children}
			<input
				accept={accept}
				className="sr-only"
				disabled={disabled}
				multiple={multiple}
				onChange={(event) => {
					const files = [...(event.target.files ?? [])]
					// Cleared, so picking the same file again still fires a change.
					event.target.value = ''
					if (files.length > 0) onFiles(files)
				}}
				type="file"
			/>
		</label>
	)
}
