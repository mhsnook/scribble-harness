import { useState } from 'react'

import { Button } from '../components/Button'
import { GrowingField } from '../components/GrowingField'
import { Notice } from '../components/Notice'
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
	/** Why sending waits for a moment, shown beside the button. The box stays
	 * open to type in. */
	hold?: string | null
	onCancel?: () => void
}

export function Composer({
	label,
	placeholder,
	send,
	failure,
	onSend,
	hold = null,
	onCancel,
}: ComposerProps) {
	const [text, setText] = useState('')
	const action = useAction(failure, (author, body: string) => onSend(body, author))
	const ready = text.trim() !== '' && hold === null && !action.pending

	const submit = async () => {
		if (!ready) return
		if (await action.run(text.trim())) setText('')
	}

	return (
		<div className="flex flex-col gap-2">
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
					<Button disabled={!ready} size="sm" type="submit">
						{action.pending ? `${send}…` : send}
					</Button>
					{onCancel === undefined ? null : (
						<Button onClick={onCancel} size="sm" variant="quiet">
							cancel
						</Button>
					)}
					{hold === null ? null : <span className="text-11 text-faint">{hold}</span>}
				</div>
			</form>
			{/* Outside the form, because the prompt is a form of its own. */}
			{action.prompt}
			{action.failure === null ? null : <Notice>{action.failure}</Notice>}
		</div>
	)
}
