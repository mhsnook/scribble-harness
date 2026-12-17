import { env, runInDurableObject } from 'cloudflare:test'

import { versionStore } from '../../src/server/versions/store'
import type { BlockRow, DraftSaved } from '../../src/shared/draft'
import type { Plan } from '../../src/shared/plan'
import type { Comment, Revision, Version } from '../../src/shared/revision'
import type { AcceptPreview, OpenedDraft } from '../../src/shared/revisions-rpc'
import type { Snapshot } from '../../src/shared/version'
import { makePlan, makeReference } from '../shared/plan-fixtures'
import { openAgentSocket } from './agent-socket'
import { agentStub, inAgent } from './scripted'

/**
 * A test client for the `RevisionsRpc` calls, over the Article Agent's socket the
 * way the app calls them. Each Article gets a fresh name, because the Artifacts
 * simulator keeps a repo per name for the whole run.
 */

export const paragraph = (id: string, ord: number, text: string): BlockRow => ({
	id,
	ord,
	json: { type: 'paragraph', content: [{ type: 'text', text }] },
})

export const textOf = (json: BlockRow['json']): string =>
	(json.content as [{ text: string }] | undefined)?.[0].text ?? ''

/** A Plan holding References `r1` and `r2`. */
export const planWithReferences: Plan = makePlan({
	references: [
		makeReference({ id: 'r1', text: 'Forty separate times.' }),
		makeReference({ id: 'r2', text: 'The council minutes.' }),
	],
})

export async function openArticle(name = `revisions-${crypto.randomUUID()}`) {
	const socket = await openAgentSocket(name)
	await socket.next('cf_agent_state')
	await inAgent(name, (agent) => agent.setState(planWithReferences))

	const call = socket.call

	return {
		name,
		socket,
		call,
		/** The Artifacts repo, read directly, so a test can check what git holds. */
		git: versionStore(env.ARTIFACTS, name),

		listBlocks: () => call<BlockRow[]>('listBlocks'),
		saveBlocks: (blocks: BlockRow[], removed: string[] = []) =>
			call<DraftSaved>('saveBlocks', { blocks, removed }),
		draftTexts: async () =>
			(await call<BlockRow[]>('listBlocks')).map((row) => textOf(row.json)),

		saveVersion: (message = 'A Version', author = 'Ana') =>
			call<Version>('saveVersion', { message, author }),
		readVersion: (oid: string) => call<Snapshot>('readVersion', oid),
		readDraft: () => call<Snapshot>('readDraft'),
		openDraft: () => call<OpenedDraft>('openDraft'),

		startRevision: (title = 'Tighten the opening', author = 'Ben') =>
			call<Revision>('startRevision', { title, author }),
		editRevision: (id: string, request: Record<string, unknown>) =>
			call<Revision>('editRevision', id, request),
		listRevisionBlocks: (id: string) => call<BlockRow[]>('listRevisionBlocks', id),
		saveRevisionBlocks: (id: string, blocks: BlockRow[], removed: string[] = []) =>
			call<DraftSaved>('saveRevisionBlocks', id, { blocks, removed }),
		saveRevisionVersion: (id: string, message = 'A Revision Version', author = 'Ben') =>
			call<Version>('saveRevisionVersion', id, { message, author }),

		submit: (id: string) => call<Revision>('submitRevision', id),
		withdraw: (id: string) => call<Revision>('withdrawRevision', id),
		decline: (id: string, author = 'Ana') =>
			call<Revision>('declineRevision', id, { author }),
		restore: (id: string) => call<Revision>('restoreRevision', id),
		preview: (id: string) => call<AcceptPreview>('previewAccept', id),
		accept: (id: string, picks: Record<string, string> = {}, author = 'Ana') =>
			call<Revision>('acceptRevision', id, { picks, author }),

		addComment: (revisionId: string, request: Record<string, unknown>) =>
			call<Comment>('addComment', revisionId, {
				type: 'comment',
				anchor: { kind: 'article' },
				body: 'Reads well.',
				author: 'Ana',
				...request,
			}),
		resolveComment: (id: string, author = 'Ana') =>
			call<Comment>('resolveComment', id, { author }),
		reopenComment: (id: string) => call<Comment>('reopenComment', id),
		answer: (id: string, referenceId: string, author = 'Ben') =>
			call<Comment>('answerSourceRequest', id, { referenceId, author }),

		/** One statement run inside the Agent, for what no RPC call answers. */
		rows: <T>(query: string, ...bindings: (string | number)[]) =>
			runInDurableObject(agentStub(name), (_agent, state) =>
				state.storage.sql.exec(query, ...bindings).toArray(),
			) as Promise<T[]>,
	}
}

export type Article = Awaited<ReturnType<typeof openArticle>>

/** A Revision with one Version that rewrites `b2`, submitted, on a Draft of
 * `b1` and `b2` saved as one Version. */
export async function submittedRevision(article: Article) {
	await article.saveBlocks([paragraph('b1', 1, 'One.'), paragraph('b2', 2, 'Two.')])
	const first = await article.saveVersion('First')
	const revision = await article.startRevision()
	await article.saveRevisionBlocks(revision.id, [paragraph('b2', 2, 'Two, tightened.')])
	const head = await article.saveRevisionVersion(revision.id)
	const submitted = await article.submit(revision.id)

	return { first, head, revision: submitted }
}
