import { Pencil } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { InlineInput } from '../components/Field'
import { cx } from '../lib/cx'

/**
 * A document's name as a field, opened from a pencil. Saves on Enter or on
 * leaving the field, and Escape keeps the old name. Answers null when nothing
 * changed.
 */
export function RenameField({
	title,
	onDone,
	className,
}: {
	title: string
	onDone: (title: string | null) => void
	className?: string
}) {
	const [draft, setDraft] = useState(title)
	const field = useRef<HTMLInputElement>(null)
	const done = useRef(false)

	useEffect(() => {
		field.current?.focus()
		field.current?.select()
	}, [])

	const finish = (save: boolean) => {
		// Enter and Escape close the field, and the blur that follows must not
		// answer a second time.
		if (done.current) return
		done.current = true
		const next = draft.trim()
		onDone(save && next !== '' && next !== title ? next : null)
	}

	return (
		<span className={cx('block min-w-0', className)} onBlur={() => finish(true)}>
			<InlineInput
				className="w-full border-edge"
				label="Document name"
				onChange={setDraft}
				onKeyDown={(event) => {
					if (event.key === 'Enter') finish(true)
					if (event.key === 'Escape') finish(false)
				}}
				ref={field}
				value={draft}
			/>
		</span>
	)
}

/** The pencil that opens a `RenameField`. */
export function RenameButton({
	title,
	onClick,
	className,
}: {
	title: string
	onClick: () => void
	className?: string
}) {
	return (
		<button
			aria-label={`Rename ${title}`}
			className={cx('shrink-0 rounded p-0.5 text-faint hover:text-ink', className)}
			onClick={onClick}
			title="Rename"
			type="button"
		>
			<Pencil aria-hidden className="size-3.5" />
		</button>
	)
}
