import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { z } from 'zod'

import { useArticleTitle } from '../article/title'
import { Screen } from '../components/Frame'
import { BackLink } from '../components/TitleBar'
import { revisionsLink } from '../revisions/links'
import { RevisionScreen } from '../revisions/RevisionScreen'
import { RevisionsProvider } from '../revisions/store'
import { useLiveRevisions } from '../revisions/useLiveRevisions'
import { REVISION_VIEWS } from '../revisions/views'

/** One Revision — `docs/revisions.md`, "The screens". The open views live in
 * `?views=`, so a link opens the Revision the way it was being read. With none
 * named, the screen opens on what suits the Revision's state. */
export const Route = createFileRoute('/a/$articleId/revisions/$revisionId')({
	component: RevisionRoute,
	validateSearch: z.object({
		views: z.array(z.enum(REVISION_VIEWS)).min(1).optional().catch(undefined),
	}),
})

function RevisionRoute() {
	const { articleId, revisionId } = Route.useParams()
	const { views } = Route.useSearch()
	const navigate = useNavigate({ from: Route.fullPath })

	return (
		<RevisionsProvider value={useLiveRevisions(articleId)}>
			<Screen>
				{/* Keyed, so a Conflict's picks and an open composer belong to one
				    Revision. */}
				<RevisionScreen
					key={revisionId}
					articleTitle={useArticleTitle(articleId)}
					back={<BackLink {...revisionsLink(articleId)}>Versions and Revisions</BackLink>}
					onViews={(next) =>
						void navigate({
							to: '/a/$articleId/revisions/$revisionId',
							params: { articleId, revisionId },
							search: { views: next },
							replace: true,
						})
					}
					revisionId={revisionId}
					views={views}
				/>
			</Screen>
		</RevisionsProvider>
	)
}
