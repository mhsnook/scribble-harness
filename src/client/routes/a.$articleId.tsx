import { createFileRoute, Outlet } from '@tanstack/react-router'
import { Fragment } from 'react'

import { articlesQuery } from '../articles/useArticles'
import { ArticleProvider } from '../lib/article'
import {
	ArticleSocketProvider,
	useArticleAgent,
	wakeArticleAgent,
} from '../lib/useArticleAgent'

/** The connection is opened above every screen of the Article — the Panels, and
 * Versions and Revisions — so moving between them keeps one socket and one Plan
 * writer. A screen opening its own would be a second writer against a blob
 * designed for one (architecture.md §3 rule 1). */
export const Route = createFileRoute('/a/$articleId')({
	component: ArticleRoute,
	// Nothing is awaited, so hovering starts both and clicking waits for neither.
	// The index carries this Article's title and status, and on a deep link it is
	// the only source for either until the socket answers.
	loader: ({ context, params }) => {
		wakeArticleAgent(params.articleId)
		void context.queryClient.ensureQueryData(articlesQuery)
	},
})

function ArticleRoute() {
	const { articleId } = Route.useParams()
	const { article, agent } = useArticleAgent(articleId)

	return (
		<ArticleProvider value={article}>
			<ArticleSocketProvider value={agent}>
				{/* Keyed, so moving to another Article starts its screens' hooks clean
				    rather than carrying the last one's debounced title into them. */}
				<Fragment key={articleId}>
					<Outlet />
				</Fragment>
			</ArticleSocketProvider>
		</ArticleProvider>
	)
}
