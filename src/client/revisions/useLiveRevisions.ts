import { useLiveQuery } from '@tanstack/react-db'

import { toComment, toRevision, toVersion } from '../../shared/revision-sync'
import { useArticle } from '../lib/article'
import type { RevisionsStore } from './store'

/**
 * The Revisions seam for the Article the `ArticleProvider` holds: live queries
 * over the synced `version`, `revision` and `comment` rows, the Plan's
 * References, and the Article Agent's calls — `docs/sync.md`.
 */
export function useLiveRevisions(articleId: string): RevisionsStore {
	const { sync, plan, revisions } = useArticle()

	// Ordered by `seq` in the query, the way the server orders the tables.
	const versionRows = useLiveQuery(
		(q) => q.from({ version: sync.version }).orderBy(({ version }) => version.seq),
		[sync.version],
	)
	const revisionRows = useLiveQuery(
		(q) => q.from({ revision: sync.revision }).orderBy(({ revision }) => revision.seq),
		[sync.revision],
	)
	const commentRows = useLiveQuery(
		(q) => q.from({ comment: sync.comment }).orderBy(({ comment }) => comment.seq),
		[sync.comment],
	)

	return {
		articleId,
		versions: versionRows.isReady ? versionRows.data.map(toVersion) : null,
		revisions: revisionRows.isReady ? revisionRows.data.map(toRevision) : null,
		comments: commentRows.isReady ? commentRows.data.map(toComment) : null,
		references: plan.plan?.references ?? null,
		actions: revisions,
	}
}
