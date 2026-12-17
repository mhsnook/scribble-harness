import type { LinkProps } from '@tanstack/react-router'

/**
 * Where the Revisions screens link to — `docs/revisions.md`, "The screens".
 *
 * Cast until the two routes exist, because a `Link` is typed against the route
 * tree and these paths are not in it yet.
 */

export function revisionsLink(articleId: string): LinkProps {
	return { to: '/a/$articleId/revisions', params: { articleId } } as unknown as LinkProps
}

export function revisionLink(articleId: string, revisionId: string): LinkProps {
	return {
		to: '/a/$articleId/revisions/$revisionId',
		params: { articleId, revisionId },
	} as unknown as LinkProps
}

export function articleLink(articleId: string): LinkProps {
	return { to: '/a/$articleId', params: { articleId } }
}
