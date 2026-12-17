import { useState } from 'react'

import type { Revision } from '../../shared/revision'
import type { StartRevisionRequest } from '../../shared/revisions-rpc'
import { Button } from '../components/Button'
import { TextField } from '../components/Field'
import { Notice } from '../components/Notice'
import { cx } from '../lib/cx'
import { useMounted } from '../lib/useMounted'
import { useAction } from './useAction'

/**
 * Starting a Revision: a title, and a description if the author has one. Closed,
 * it is one button, so the list it sits above stays the first thing read.
 */

export interface StartRevisionProps {
	onStart: (request: StartRevisionRequest) => Promise<Revision>
	/** The Revision just started, so the caller can open it. */
	onStarted?: (revision: Revision) => void
	className?: string
}

export function StartRevision({ onStart, onStarted, className }: StartRevisionProps) {
	const [open, setOpen] = useState(false)
	const [title, setTitle] = useState('')
	const [description, setDescription] = useState('')

	const mounted = useMounted()
	const start = useAction('The Revision did not start.', async (author) => {
		const trimmed = description.trim()
		const revision = await onStart({
			title: title.trim(),
			...(trimmed === '' ? {} : { description: trimmed }),
			author,
		})
		setTitle('')
		setDescription('')
		setOpen(false)
		// Opening it is skipped once the person has left this screen.
		if (mounted()) onStarted?.(revision)
	})

	if (!open) {
		return (
			<Button
				className={cx('self-start', className)}
				onClick={() => setOpen(true)}
				size="sm"
			>
				start a Revision
			</Button>
		)
	}

	const ready = title.trim() !== '' && !start.pending

	return (
		<div className={cx('flex flex-col gap-2', className)}>
			<form
				aria-label="Start a Revision"
				className="flex flex-col gap-2 rounded-lg border border-edge bg-surface p-2.5"
				onSubmit={(event) => {
					event.preventDefault()
					if (ready) void start.run()
				}}
			>
				<TextField
					label="Title"
					onChange={setTitle}
					placeholder="What it changes"
					value={title}
				/>
				<TextField
					label="Why"
					onChange={setDescription}
					placeholder="Optional. What the Team should know before reading it."
					rows={3}
					value={description}
				/>
				<p className="text-11 leading-snug text-faint">
					A Revision starts from the newest Version of the Draft. If the Draft has changed
					since, starting saves a Version of it first.
				</p>
				<div className="flex gap-1.5">
					<Button disabled={!ready} size="sm" type="submit">
						{start.pending ? 'starting…' : 'start'}
					</Button>
					<Button onClick={() => setOpen(false)} size="sm" variant="quiet">
						cancel
					</Button>
				</div>
			</form>
			{start.prompt}
			{start.failure === null ? null : <Notice>{start.failure}</Notice>}
		</div>
	)
}
