import { Link } from '@tanstack/react-router'

import { buttonClass, ButtonGroup } from '../components/Button'

/** Switches a document between reading its text and editing its pages. Both
 * links carry `?page=` over, so the other screen opens where the writer is. */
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
		<ButtonGroup label="Read or edit the document">
			<Link to="/documents/$documentId/read" {...shared}>
				read
			</Link>
			<Link to="/documents/$documentId" {...shared}>
				edit
			</Link>
		</ButtonGroup>
	)
}
