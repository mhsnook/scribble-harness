import { Link } from '@tanstack/react-router'

import { buttonClass, ButtonGroup } from '../components/Button'

/** Switches a document between the page-by-page reader and the full text. Both
 * links carry `?page=` over, so the other reader opens where the writer is. */
export function ViewToggle() {
	const shared = {
		from: '/documents/$documentId',
		params: true,
		search: true,
		activeOptions: { exact: true, includeSearch: false },
		activeProps: { className: buttonClass({ size: 'sm', pressed: true }) },
		inactiveProps: { className: buttonClass({ size: 'sm' }) },
	} as const

	return (
		<ButtonGroup label="How to read the document">
			<Link to="/documents/$documentId" {...shared}>
				page by page
			</Link>
			<Link to="/documents/$documentId/read" {...shared}>
				full text
			</Link>
		</ButtonGroup>
	)
}
