import { Pencil } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { InlineInput } from '../components/Field'
import { cx } from '../lib/cx'

/**
 * A name as a field, opened from a pencil. Saves on Enter or on leaving the
 * field, and Escape keeps the old name. Answers null when nothing changed.
 */
export function RenameField({
	title,
	onDone,
	label = 'Document name',
	allowEmpty = false,
	className,
}: {
	title: string
	onDone: (title: string | null) => void
	/** Names the field for a screen reader. */
	label?: string
	/** Lets an empty name through, for a name that clearing removes. */
	allowEmpty?: boolean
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
		onDone(save && (next !== '' || allowEmpty) && next !== title ? next : null)
	}

	return (
		<span className={cx('block min-w-0', className)} onBlur={() => finish(true)}>
			<InlineInput
				className="w-full border-edge"
				label={label}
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
