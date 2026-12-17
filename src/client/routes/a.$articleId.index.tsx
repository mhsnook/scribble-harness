import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'

import { type ArticleStatus, displayTitle } from '../../shared/article'
import { ArticlePanels } from '../article/ArticlePanels'
import { StatusPicker } from '../article/StatusPicker'
import { useSeedTitle, useTitleCopy } from '../article/title'
import { usePanels } from '../article/usePanels'
import { useArticleEntry, useEditArticle } from '../articles/useArticles'
import { useNewTitle } from '../articles/useNewArticle'
import { ArticleBar } from '../components/ArticleBar'
import { Button, buttonClass } from '../components/Button'
import { Screen } from '../components/Frame'
import { Notice } from '../components/Notice'
import { Skeleton } from '../components/Skeleton'
import { BackLink } from '../components/TitleBar'
import { useArticle } from '../lib/article'
import { useArticleSocket } from '../lib/useArticleAgent'

/** The Article screen: its Panels, under the connection `a.$articleId` opens. */
export const Route = createFileRoute('/a/$articleId/')({
	component: ArticleWindow,
})

function ArticleWindow() {
	const { articleId } = Route.useParams()
	const agent = useArticleSocket()
	const navigate = useNavigate()
	const connection = useArticle().plan
	const { plan } = connection
	const panels = usePanels(articleId)
	const index = useEditArticle()
	const entry = useArticleEntry(articleId)

	useSeedTitle(connection, useNewTitle())
	const copyFailure = useTitleCopy(articleId, plan?.title ?? null)
	const failure = copyFailure ?? index.failure

	const archive = () => {
		index.edit(articleId, { archived: true })
		void navigate({ to: '/' })
	}

	const setStatus = (status: ArticleStatus) => index.edit(articleId, { status })

	// The index row stands in until the socket answers with the real one, and
	// `null` until neither has. `''` cannot say that: it is also the title the
	// writer cleared, which the bar draws as "Untitled article".
	const title = plan?.title ?? entry?.title ?? null

	return (
		<Screen>
			<ArticleBar
				back={<BackLink to="/">Articles</BackLink>}
				onToggle={panels.toggle}
				open={panels.open}
				stacked={panels.narrow}
				status={
					<>
						<Link
							className={buttonClass({ size: 'sm', variant: 'quiet' })}
							params={{ articleId }}
							to="/a/$articleId/revisions"
						>
							Versions and Revisions
						</Link>
						{entry === undefined ? (
							<Skeleton className="w-24" label="Opening the Article" />
						) : (
							<>
								<StatusPicker onStatus={setStatus} status={entry.status} />
								<Button onClick={archive} size="sm" variant="quiet">
									archive
								</Button>
							</>
						)}
					</>
				}
				title={title === null ? null : displayTitle(title)}
			/>
			{failure === null ? null : (
				<div className="shrink-0 px-3 pt-2">
					<Notice>{failure}</Notice>
				</div>
			)}
			<ArticlePanels agent={agent} open={panels.open} scale={panels.scale} />
		</Screen>
	)
}
