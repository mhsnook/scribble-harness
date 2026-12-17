import { createContext, useContext, useEffect, useState } from 'react'

import type { Reference } from '../../shared/plan/schema'
import type { Comment, Revision, Version } from '../../shared/revision'
import type { RevisionsRpc } from '../../shared/revisions-rpc'
import type { Snapshot } from '../../shared/version'
import { failureText } from '../lib/failure'

/**
 * The seam the Versions and Revisions screens arrive through —
 * `docs/revisions.md`. The lists are live reads of the synced rows; `actions`
 * are the Article Agent's calls, and each rejects with the sentence to show.
 *
 * Every list is null until it has been read, so a screen can tell "not read
 * yet" from "none".
 */
export type RevisionsStore = {
	versions: Version[] | null
	revisions: Revision[] | null
	comments: Comment[] | null
	/** The Plan's References now: what a Source request is answered from. */
	references: Reference[] | null
	actions: RevisionsRpc
}

const RevisionsContext = createContext<RevisionsStore | null>(null)

export const RevisionsProvider = RevisionsContext.Provider

export function useRevisions(): RevisionsStore {
	const store = useContext(RevisionsContext)
	if (store === null) {
		throw new Error('A Revisions screen needs a RevisionsProvider above it.')
	}

	return store
}

/** What an async read holds: nothing yet, the value, or why it failed. */
export type Read<T> =
	| { state: 'reading' }
	| { state: 'read'; value: T }
	| { state: 'failed'; failure: string }

/**
 * Snapshots by oid, one cache per set of actions. A Version never changes once
 * saved, so a snapshot read once is good for as long as the screen is open.
 */
const snapshotCache = new WeakMap<RevisionsRpc, Map<string, Promise<Snapshot>>>()

export function readSnapshot(actions: RevisionsRpc, oid: string): Promise<Snapshot> {
	const cache = snapshotCache.get(actions) ?? new Map<string, Promise<Snapshot>>()
	snapshotCache.set(actions, cache)

	const held = cache.get(oid)
	if (held !== undefined) return held

	const read = actions.readVersion(oid)
	cache.set(oid, read)
	// A failed read is forgotten, so opening the Version again tries again.
	read.catch(() => cache.delete(oid))

	return read
}

/**
 * Reads an async value, again whenever `key` changes. Null `key` reads nothing
 * and stays `reading`. The read is keyed rather than tracked by identity,
 * because the callers build `read` inline on every render.
 *
 * `subject` names what is read, and defaults to `key`. A read again of the same
 * subject keeps the last answer on screen until the new one lands, so that what
 * a person is doing beside it — a failure they are reading, a Comment half
 * typed — stays mounted. A read of a different subject answers `reading` until
 * it lands, because the last answer would be shown under the new one's name.
 */
export function useRead<T>(
	key: string | null,
	read: () => Promise<T>,
	what: string,
	subject: string | null = key,
): Read<T> {
	const [held, setHeld] = useState<{ subject: string | null; read: Read<T> } | null>(null)

	useEffect(() => {
		if (key === null) return

		let live = true
		read().then(
			(value) => {
				if (live) setHeld({ subject, read: { state: 'read', value } })
			},
			(error: unknown) => {
				if (live) {
					setHeld({
						subject,
						read: { state: 'failed', failure: failureText(what, error) ?? what },
					})
				}
			},
		)

		return () => {
			live = false
		}
		// `read` and `what` change identity every render and say nothing new; the
		// key is what names the value, and the subject only changes with it.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [key])

	return held === null || key === null || held.subject !== subject
		? { state: 'reading' }
		: held.read
}

/** One Version's snapshot, or null `oid` for none. */
export function useSnapshot(oid: string | null): Read<Snapshot> {
	const { actions } = useRevisions()

	return useRead(
		oid,
		() => readSnapshot(actions, oid ?? ''),
		'This Version did not open.',
	)
}

/**
 * Counts the times the window has come back into focus, for a read to key on.
 * The Draft's typing syncs no row, so a read of the Draft goes stale while the
 * writer is in another tab, and coming back is when to read it again.
 */
export function useFocusCount(): number {
	const [count, setCount] = useState(0)

	useEffect(() => {
		const again = () => setCount((held) => held + 1)
		window.addEventListener('focus', again)
		return () => window.removeEventListener('focus', again)
	}, [])

	return count
}
