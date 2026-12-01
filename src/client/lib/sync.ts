import type { Collection } from '@tanstack/db'

import {
	type NoteRow,
	type OfferRow,
	type RoundRow,
	syncCollections,
} from '../../shared/sync'
import { roomClients } from './rooms'

/**
 * One party-db connection per Article — the second socket of `docs/sync.md`,
 * carrying the `note`, `round` and `offer` collections.
 */

export type ArticleSync = {
	note: Collection<NoteRow>
	round: Collection<RoundRow>
	offer: Collection<OfferRow>
}

const articles = roomClients<ArticleSync>('article-agent', syncCollections, (db) => ({
	note: db.note as Collection<NoteRow>,
	round: db.round as Collection<RoundRow>,
	offer: db.offer as Collection<OfferRow>,
}))

/** A lookup, not a connect, so it is safe in render. */
export const articleSync = articles.get

/** Holds the Article's client open until the returned release is called. */
export const retainArticleSync = articles.retain
