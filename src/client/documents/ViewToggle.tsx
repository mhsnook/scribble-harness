import { Link } from '@tanstack/react-router'

import { buttonClass, ButtonGroup } from '../components/Button'

/** Switches a document between the page-by-page reader and the full text,
 * keeping the page the writer is on. */
export function ViewToggle({
	documentId,
	view,
	place,
}: {
	documentId: string
	view: 'pages' | 'text'
	/** The page on screen, which the other view opens at. */
	place: number
}) {
	const shared = {
		params: { documentId },
		search: { page: place },
		activeOptions: { exact: true, includeSearch: false },
	} as const

	return (
		<ButtonGroup label="How to read the document">
			<Link
				className={buttonClass({ size: 'sm', pressed: view === 'pages' })}
				to="/documents/$documentId"
				{...shared}
			>
				page by page
			</Link>
			<Link
				className={buttonClass({ size: 'sm', pressed: view === 'text' })}
				to="/documents/$documentId/read"
				{...shared}
			>
				full text
			</Link>
		</ButtonGroup>
	)
}
