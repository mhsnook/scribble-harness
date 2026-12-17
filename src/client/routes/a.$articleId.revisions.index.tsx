import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { z } from 'zod'

import { useArticleTitle } from '../article/title'
import { Screen } from '../components/Frame'
import { BackLink } from '../components/TitleBar'
import { articleLink } from '../revisions/links'
import { RevisionsScreen } from '../revisions/RevisionsScreen'
import { RevisionsProvider } from '../revisions/store'
import { useLiveRevisions } from '../revisions/useLiveRevisions'

/** The Draft's Versions and the Article's Revisions — `docs/revisions.md`, "The
 * screens". The Versions open on the right live in `?picked=`, so a link opens
 * the same Version or the same pair. */
export const Route = createFileRoute('/a/$articleId/revisions/')({
	component: RevisionsRoute,
	validateSearch: z.object({
		picked: z.array(z.string()).max(2).optional().catch(undefined),
	}),
})

/** One array for every render with nothing open. */
const noneOpen: readonly string[] = []

function RevisionsRoute() {
	const { articleId } = Route.useParams()
	const { picked } = Route.useSearch()
	const navigate = useNavigate({ from: Route.fullPath })

	return (
		<RevisionsProvider value={useLiveRevisions(articleId)}>
			<Screen>
				<RevisionsScreen
					articleId={articleId}
					articleTitle={useArticleTitle(articleId)}
					back={<BackLink {...articleLink(articleId)}>Article</BackLink>}
					onPicked={(next) =>
						void navigate({
							to: '/a/$articleId/revisions',
							params: { articleId },
							search: { picked: next.length === 0 ? undefined : next },
							replace: true,
						})
					}
					onStarted={(revision) =>
						void navigate({
							to: '/a/$articleId/revisions/$revisionId',
							params: { articleId, revisionId: revision.id },
						})
					}
					picked={picked ?? noneOpen}
				/>
			</Screen>
		</RevisionsProvider>
	)
}
