import { useId } from 'react'

import { Button } from '../components/Button'
import { Notice } from '../components/Notice'
import { useAction } from './useAction'

/**
 * One button that moves a Revision, with its own pending state and failure. A
 * button the guards refuse stays on screen, disabled, with the guard's sentence
 * under it, unless `describedBy` names a list that says why already.
 */
export function GuardedButton({
	label,
	failure,
	refused,
	write,
	named = true,
	accent = false,
	quiet = false,
	describedBy,
}: {
	label: string
	failure: string
	refused: string | null
	write: (author: string) => Promise<unknown>
	named?: boolean
	accent?: boolean
	quiet?: boolean
	describedBy?: string
}) {
	const action = useAction(failure, write, { named })
	const reasonId = useId()

	return (
		<div className="flex max-w-full flex-col gap-1.5">
			<Button
				aria-describedby={refused === null ? undefined : (describedBy ?? reasonId)}
				className="self-start"
				disabled={refused !== null || action.pending}
				onClick={() => void action.run()}
				variant={accent ? 'accent' : quiet ? 'quiet' : 'default'}
			>
				{action.pending ? `${label}…` : label}
			</Button>
			{refused === null || describedBy !== undefined ? null : (
				<p className="max-w-[18rem] text-12 text-muted" id={reasonId}>
					{refused}
				</p>
			)}
			{action.prompt}
			{action.failure === null ? null : <Notice>{action.failure}</Notice>}
		</div>
	)
}
