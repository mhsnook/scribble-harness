import { type ReactNode, useState } from 'react'

import { failureText } from '../lib/failure'
import { NamePrompt } from './NamePrompt'
import { useAuthorName } from './useAuthorName'

/**
 * One async write, as the place that starts it sees it: whether it is in
 * flight, why it failed, and the name prompt when it needs a name that is not
 * set yet. The caller draws `prompt` and `failure` where the person was acting.
 */

export type Action<Args extends unknown[]> = {
	/** Answers true once the write lands, and false when it failed or the person
	 * cancelled the name prompt. */
	run: (...args: Args) => Promise<boolean>
	pending: boolean
	failure: string | null
	/** The name prompt while a write waits on it, and null otherwise. */
	prompt: ReactNode
}

type Waiting<Args> = { args: Args; settle: (landed: boolean) => void }

/**
 * `what` opens the failure sentence: "The Version was not saved." `write` takes
 * the author first. With `named: false` the write needs no name, so it never
 * asks for one and takes whatever name is set, or an empty string.
 */
export function useAction<Args extends unknown[]>(
	what: string,
	write: (author: string, ...args: Args) => Promise<unknown>,
	{ named = true }: { named?: boolean } = {},
): Action<Args> {
	const { name } = useAuthorName()
	const [pending, setPending] = useState(false)
	const [failure, setFailure] = useState<string | null>(null)
	const [waiting, setWaiting] = useState<Waiting<Args> | null>(null)

	const perform = async (author: string, args: Args): Promise<boolean> => {
		setPending(true)
		setFailure(null)

		try {
			await write(author, ...args)
			return true
		} catch (error) {
			setFailure(failureText(what, error))
			return false
		} finally {
			setPending(false)
		}
	}

	const run = (...args: Args): Promise<boolean> => {
		if (!named || name !== null) return perform(name ?? '', args)

		setFailure(null)
		return new Promise((settle) => setWaiting({ args, settle }))
	}

	const prompt =
		waiting === null ? null : (
			<NamePrompt
				onCancel={() => {
					waiting.settle(false)
					setWaiting(null)
				}}
				onName={(typed) => {
					setWaiting(null)
					void perform(typed, waiting.args).then(waiting.settle)
				}}
			/>
		)

	return { run, pending, failure, prompt }
}
