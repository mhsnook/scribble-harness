import { useAgent } from 'agents/react'
import {
	createContext,
	useContext,
	useEffect,
	useEffectEvent,
	useRef,
	useState,
} from 'react'

import type { BlockRow, DraftChange, DraftSaved } from '../../shared/draft'
import type { Note, NoteRuling } from '../../shared/note'
import type { Offer, Ruling } from '../../shared/offer'
import type { Plan } from '../../shared/plan'
import type { ReviewRequest, Round } from '../../shared/review'
import type { Comment, Revision, Version } from '../../shared/revision'
import type { AcceptPreview, OpenedDraft, RevisionsRpc } from '../../shared/revisions-rpc'
import type { Snapshot } from '../../shared/version'
import { usePlanChannel } from '../plan/usePlan'
import type { Article, DraftStore, NoteStore, OfferStore } from './article'
import { parseFrame } from './frames'
import { articleSync, retainArticleSync } from './sync'

/**
 * Opens one Article Agent and hands out the things that ride its one
 * multiplexed socket: the Plan channel, the stores over `@callable` RPC, and
 * the client itself for `useAgentChat` — architecture.md §4.4. It rides one
 * socket because a second one would mean a second Plan writer, which
 * architecture.md §3 rule 1 forbids.
 */

export type ArticleSocket = ReturnType<typeof useAgent<Plan>>

const ArticleSocketContext = createContext<ArticleSocket | null>(null)

/** The socket, for the screens under the Article route that hand it to
 * `useAgentChat`. The route opens it once for all of them. */
export const ArticleSocketProvider = ArticleSocketContext.Provider

export function useArticleSocket(): ArticleSocket {
	const socket = useContext(ArticleSocketContext)
	if (socket === null) {
		throw new Error('An Article screen needs an ArticleSocketProvider above it.')
	}

	return socket
}

export type ArticleConnection = {
	article: Article
	agent: ArticleSocket
}

/**
 * Builds the Article Agent without connecting to it. A plain GET on the Agent's
 * route wakes the Durable Object and runs its `onStart`, so the socket the
 * Article screen opens a moment later finds it already up. The answer is thrown
 * away, and a failure here only means the screen waits as it would have.
 */
export function wakeArticleAgent(articleId: string): void {
	// Matches the path routeAgentRequest maps onto the binding, so this reaches
	// the same Durable Object that server/index.ts wires up.
	void fetch(`/agents/article-agent/${encodeURIComponent(articleId)}`).catch(() => {})
}

export function useArticleAgent(articleId: string): ArticleConnection {
	// The Plan writer is built once, so it reaches the client through this rather
	// than closing over one. Filled in an effect, which is late enough, because
	// nothing sends a Plan until the writer has typed.
	const socket = useRef<ArticleSocket | null>(null)
	const send = useEffectEvent((next: Plan) => socket.current?.setState(next))
	const channel = usePlanChannel(send)

	const agent = useAgent<Plan>({
		agent: 'article-agent',
		name: articleId,
		onStateUpdate: channel.onStateUpdate,
		onMessage: (event: MessageEvent) => {
			channel.onFrame(parseFrame(event.data))
		},
	})

	useEffect(() => {
		socket.current = agent
	}, [agent])

	/** One `@callable` RPC on whichever client is current. */
	const call = useEffectEvent(
		<T>(method: string, args?: unknown[], timeout?: number): Promise<T> =>
			agent.call<T>(method, args, timeout === undefined ? undefined : { timeout }),
	)

	// Lazy `useState` and not `useMemo`, because the identity is the contract:
	// `useDraft` and `useNotes` each load the Blocks once per `draft` store, and
	// React may recompute a `useMemo`. The other two stores are built the same
	// way, so no reader has to check which one it may key on.
	const [offers] = useState<OfferStore>(() => ({
		setOfferDisposition: (id: string, ruling: Ruling) =>
			call<Offer>('setOfferDisposition', [id, ruling]),
		restoreOffer: (id: string) => call<Offer>('restoreOffer', [id]),
	}))

	const [draft] = useState<DraftStore>(() => ({
		listBlocks: () => call<BlockRow[]>('listBlocks'),
		openDraft: () => call<OpenedDraft>('openDraft'),
		// Uses a shorter timeout than the SDK's 30-second default, because a save
		// that has not landed leaves "Saving…" on screen, and half a minute of
		// that says something is fine when it is not.
		saveBlocks: (change: DraftChange) =>
			call<DraftSaved>('saveBlocks', [change], SAVE_TIMEOUT),
	}))

	const [notes] = useState<NoteStore>(() => ({
		// A short call even for a thorough pass — `NoteStore.startReview`.
		startReview: (request: ReviewRequest) => call<Round>('startReview', [request]),
		setNoteDisposition: (id: string, ruling: NoteRuling) =>
			call<Note>('setNoteDisposition', [id, ruling]),
		resolveNote: (id: string) => call<Note>('resolveNote', [id]),
		restoreNote: (id: string) => call<Note>('restoreNote', [id]),
	}))

	const [revisions] = useState<RevisionsRpc>(() => ({
		saveVersion: (request) => call<Version>('saveVersion', [request]),
		readVersion: (oid) => call<Snapshot>('readVersion', [oid]),
		readDraft: () => call<Snapshot>('readDraft'),
		openDraft: () => call<OpenedDraft>('openDraft'),
		startRevision: (request) => call<Revision>('startRevision', [request]),
		editRevision: (id, request) => call<Revision>('editRevision', [id, request]),
		listRevisionBlocks: (revisionId) =>
			call<BlockRow[]>('listRevisionBlocks', [revisionId]),
		// The Draft's timeout, for the reason `saveBlocks` gives.
		saveRevisionBlocks: (revisionId, change) =>
			call<DraftSaved>('saveRevisionBlocks', [revisionId, change], SAVE_TIMEOUT),
		saveRevisionVersion: (revisionId, request) =>
			call<Version>('saveRevisionVersion', [revisionId, request]),
		submitRevision: (id) => call<Revision>('submitRevision', [id]),
		withdrawRevision: (id) => call<Revision>('withdrawRevision', [id]),
		declineRevision: (id, request) => call<Revision>('declineRevision', [id, request]),
		restoreRevision: (id) => call<Revision>('restoreRevision', [id]),
		previewAccept: (id) => call<AcceptPreview>('previewAccept', [id]),
		acceptRevision: (id, request) => call<Revision>('acceptRevision', [id, request]),
		addComment: (revisionId, request) =>
			call<Comment>('addComment', [revisionId, request]),
		resolveComment: (id, request) => call<Comment>('resolveComment', [id, request]),
		reopenComment: (id) => call<Comment>('reopenComment', [id]),
		answerSourceRequest: (id, request) =>
			call<Comment>('answerSourceRequest', [id, request]),
	}))

	// The party-db socket, cached per Article in `lib/sync.ts` — a lookup, not
	// a connect, so it is safe in render.
	const sync = articleSync(articleId)

	useEffect(() => retainArticleSync(articleId), [articleId])

	return {
		article: { offers, draft, notes, revisions, sync, plan: channel.connection },
		agent,
	}
}

/** How long a save may be in flight before it is called failed. */
const SAVE_TIMEOUT = 10_000
