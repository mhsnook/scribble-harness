import {
	type QueryKey,
	type UseQueryResult,
	useQuery,
	useQueryClient,
} from '@tanstack/react-query'
import { createContext, useContext, useEffect, useRef } from 'react'

import type { Reference } from '../../shared/plan/schema'
import type { Comment, Revision, Version } from '../../shared/revision'
import type { AcceptPreview, RevisionsRpc } from '../../shared/revisions-rpc'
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
	/** Names the reads in the query cache, so two Articles never share one. */
	articleId: string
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
 * A query as a screen shows it. A query read again keeps its last value until
 * the new one lands, so what a person is doing beside it stays mounted. With
 * `fromThisMount`, a value or failure cached by an earlier mount shows as
 * reading until this mount's own read lands, because it may no longer hold.
 */
export function toRead<T>(
	query: UseQueryResult<T>,
	failureLead: string,
	{ fromThisMount = false }: { fromThisMount?: boolean } = {},
): Read<T> {
	if (fromThisMount && !query.isFetchedAfterMount) return { state: 'reading' }

	if (query.status === 'error') {
		return {
			state: 'failed',
			failure: failureText(failureLead, query.error) ?? failureLead,
		}
	}

	return query.status === 'success'
		? { state: 'read', value: query.data }
		: { state: 'reading' }
}

/** The reads below fail once and say so, because a retry against an Article
 * Agent that refused would only delay the sentence. */
const once = { retry: false } as const

/**
 * One Version's snapshot, or null `oid` for none. A Version never changes once
 * saved, so it is read once. Another oid is another query, so opening another
 * Version shows Loading rather than the last one's text under its name.
 */
export function useVersionQuery(oid: string | null): UseQueryResult<Snapshot> {
	const { articleId, actions } = useRevisions()

	return useQuery({
		queryKey: ['version', articleId, oid],
		queryFn: () => actions.readVersion(oid ?? ''),
		enabled: oid !== null,
		staleTime: Infinity,
		...once,
	})
}

export function useSnapshot(oid: string | null): Read<Snapshot> {
	return toRead(useVersionQuery(oid), 'This Version did not open.')
}

export const draftKey = (articleId: string) => ['draft', articleId]
export const previewKey = (articleId: string, revisionId: string) => [
	'preview',
	articleId,
	revisionId,
]

/**
 * The Draft as it stands. Stale as soon as it is read, because the Draft's
 * typing syncs no row, so coming back to the window reads it again. Each mount
 * shows Loading until its own read lands, because the Draft may have changed
 * since another mount cached it.
 */
export function useDraftNow(enabled: boolean): Read<Snapshot> {
	const { articleId, actions } = useRevisions()
	const query = useQuery({
		queryKey: draftKey(articleId),
		queryFn: () => actions.readDraft(),
		enabled,
		staleTime: 0,
		...once,
	})

	return toRead(query, 'The Draft did not open.', { fromThisMount: true })
}

/** What Accepting would do now. Stale as soon as it is read, and read afresh by
 * each mount, for the reasons the Draft is. */
export function useAcceptPreview(
	revisionId: string,
	enabled: boolean,
): Read<AcceptPreview> {
	const { articleId, actions } = useRevisions()
	const query = useQuery({
		queryKey: previewKey(articleId, revisionId),
		queryFn: () => actions.previewAccept(revisionId),
		enabled,
		staleTime: 0,
		...once,
	})

	return toRead(query, 'Accepting could not be checked.', {
		fromThisMount: true,
	})
}

/**
 * Marks the queries named stale whenever `trigger` changes after the first
 * render, so a mounted reader reads them again. The caller builds `trigger`
 * from the rows the answers depend on.
 */
export function useReadAgainOn(trigger: string, keys: readonly QueryKey[]): void {
	const client = useQueryClient()
	const seen = useRef<string | null>(null)

	useEffect(() => {
		if (seen.current === null || seen.current === trigger) {
			seen.current = trigger
			return
		}
		seen.current = trigger
		for (const queryKey of keys) void client.invalidateQueries({ queryKey })
		// `keys` is built inline on every render and names the same queries, so
		// only the trigger decides when they are read again.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [trigger, client])
}
