import { type ReactNode, useState } from 'react'

import { Button } from '../components/Button'
import { GrowingField } from '../components/GrowingField'
import { Notice } from '../components/Notice'
import { cx } from '../lib/cx'
import { useAction } from './useAction'

/**
 * A box to write one thing and send it: a Version's message, a Comment, a
 * reply. It clears once the write lands, and keeps the text when the write
 * fails, so nothing typed is lost to a refusal.
 */

export interface ComposerProps {
	/** Names the field for a screen reader. */
	label: string
	placeholder: string
	/** The button's words: "save a Version", "comment". */
	send: string
	/** The failure sentence's opening: "The Version was not saved." */
	failure: string
	onSend: (text: string, author: string) => Promise<unknown>
	/** Why the box is closed, in the guard's sentence. It stays drawn, and says so. */
	refused?: string | null
	/** Why sending waits for a moment, shown beside the button. The box stays
	 * open to type in. */
	hold?: string | null
	/** A line under the box, such as what saving does. */
	note?: ReactNode
	onCancel?: () => void
	/** The rose button, for the one composer a screen is waiting on. */
	accent?: boolean
	className?: string
}

export function Composer({
	label,
	placeholder,
	send,
	failure,
	onSend,
	refused = null,
	hold = null,
	note,
	onCancel,
	accent = false,
	className,
}: ComposerProps) {
	const [text, setText] = useState('')
	const action = useAction(failure, (author, body: string) => onSend(body, author))
	const ready = text.trim() !== '' && refused === null && hold === null && !action.pending

	const submit = async () => {
		if (!ready) return
		if (await action.run(text.trim())) setText('')
	}

	return (
		<div className={cx('flex flex-col gap-2', className)}>
			<form
				aria-label={label}
				className="flex flex-col gap-2"
				onSubmit={(event) => {
					event.preventDefault()
					void submit()
				}}
			>
				<div className="flex items-end gap-2 rounded-lg border border-edge bg-surface px-2.5 py-1.5 focus-within:border-ink/40">
					<GrowingField
						disabled={refused !== null}
						label={label}
						onChange={setText}
						onKeyDown={(event) => {
							if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
								event.preventDefault()
								void submit()
							}
						}}
						placeholder={placeholder}
						value={text}
					/>
				</div>
				<div className="flex flex-wrap items-center gap-1.5">
					<Button
						disabled={!ready}
						size="sm"
						type="submit"
						variant={accent ? 'accent' : 'default'}
					>
						{action.pending ? `${send}…` : send}
					</Button>
					{onCancel === undefined ? null : (
						<Button onClick={onCancel} size="sm" variant="quiet">
							cancel
						</Button>
					)}
					{(hold ?? note) === undefined ? null : (
						<span className="text-11 text-faint">{hold ?? note}</span>
					)}
				</div>
				{refused === null ? null : <p className="text-12 text-muted">{refused}</p>}
			</form>
			{/* Outside the form, because the prompt is a form of its own. */}
			{action.prompt}
			{action.failure === null ? null : <Notice>{action.failure}</Notice>}
		</div>
	)
}
