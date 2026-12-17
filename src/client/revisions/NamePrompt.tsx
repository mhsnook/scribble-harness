import { useState } from 'react'

import { Button } from '../components/Button'
import { TextField } from '../components/Field'
import { cx } from '../lib/cx'
import { forgetAuthorName, useAuthorName } from './useAuthorName'

export interface NamePromptProps {
	/** The name typed, once it is set. The write that asked carries on from here. */
	onName: (name: string) => void
	onCancel: () => void
	className?: string
}

/** Asks for the person's name in the place they were writing, once. */
export function NamePrompt({ onName, onCancel, className }: NamePromptProps) {
	const { setName } = useAuthorName()
	const [typed, setTyped] = useState('')
	const ready = typed.trim() !== ''

	return (
		<form
			aria-label="Your name"
			className={cx(
				'flex flex-col gap-2 rounded-lg border border-edge bg-sunk p-2.5',
				className,
			)}
			onSubmit={(event) => {
				event.preventDefault()
				if (!ready) return

				setName(typed)
				onName(typed.trim())
			}}
		>
			<p className="text-12 leading-snug text-muted">
				Type your name once. It goes on everything you write here, and this browser keeps
				it.
			</p>
			<TextField
				hiddenLabel="Your name"
				onChange={setTyped}
				placeholder="Your name"
				size="sm"
				value={typed}
			/>
			<div className="flex gap-1.5">
				<Button disabled={!ready} size="sm" type="submit">
					carry on
				</Button>
				<Button onClick={onCancel} size="sm" variant="quiet">
					cancel
				</Button>
			</div>
		</form>
	)
}

/** Who the person is writing as, with a way to change it. */
export function AuthorLine({ className }: { className?: string }) {
	const { name } = useAuthorName()
	if (name === null) return null

	return (
		<span className={cx('flex items-baseline gap-1.5 text-12 text-faint', className)}>
			writing as <span className="text-muted">{name}</span>
			<Button onClick={forgetAuthorName} variant="link">
				change
			</Button>
		</span>
	)
}
