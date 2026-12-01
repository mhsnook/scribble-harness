import {
	type ArticleEdit,
	type ArticleEntry,
	articleListSchema,
	articleReplySchema,
} from '../../shared/article'
import { send } from '../lib/http'

/**
 * The article index over HTTP — the one store that is not reactive (`docs/articles.md`).
 *
 * Answers are parsed rather than asserted, so a route that drifts from the
 * shared schema fails here with a sentence rather than rendering half a row.
 */

const base = '/api/articles'

export async function fetchArticles(): Promise<ArticleEntry[]> {
	const answer = await send(base)

	return articleListSchema.parse(answer).articles
}

/** Untitled: the name travels into the Article screen and reaches the index as a
 * copy of the Plan's, so nothing may name a row ahead of the Plan
 * (architecture.md §4.6). */
export async function createArticle(): Promise<ArticleEntry> {
	const answer = await send(base, { method: 'POST', json: {} })

	return articleReplySchema.parse(answer).article
}

export async function editArticle(id: string, edit: ArticleEdit): Promise<ArticleEntry> {
	const answer = await send(`${base}/${encodeURIComponent(id)}`, {
		method: 'PATCH',
		json: edit,
	})

	return articleReplySchema.parse(answer).article
}

/** For the new-Article dialog the writer backed out of. Not Archiving, which is
 * what putting a real Article away is. */
export async function discardArticle(id: string): Promise<void> {
	await send(`${base}/${encodeURIComponent(id)}`, { method: 'DELETE' })
}
