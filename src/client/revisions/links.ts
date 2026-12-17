import type { LinkProps } from '@tanstack/react-router'

/** Where the Revisions screens link to — `docs/revisions.md`, "The screens". */

export function revisionsLink(articleId: string): LinkProps {
	return { to: '/a/$articleId/revisions', params: { articleId } }
}

export function revisionLink(articleId: string, revisionId: string): LinkProps {
	return {
		to: '/a/$articleId/revisions/$revisionId',
		params: { articleId, revisionId },
	}
}

export function articleLink(articleId: string): LinkProps {
	return { to: '/a/$articleId', params: { articleId } }
}
