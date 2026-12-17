import type { Comment, Revision, Version } from '../../shared/revision'

/**
 * The conversation's one timeline: the Revision starting, its Versions, its
 * Comments, and the state changes read off its timestamps, in time order.
 *
 * The row keeps only the latest submit and the latest ruling, so a Revision
 * withdrawn and submitted again shows one submit, at the later time.
 */

/** A Comment that opens a thread, with its replies oldest first. */
export type Thread = { comment: Comment; replies: Comment[] }

export type TimelineItem =
	| { kind: 'started'; at: number; author: string }
	| { kind: 'version'; at: number; version: Version }
	| { kind: 'thread'; at: number; thread: Thread }
	| { kind: 'submitted'; at: number }
	| {
			kind: 'decided'
			at: number
			state: 'accepted' | 'declined'
			by: string | null
	  }

/** Every thread on one Revision, oldest first. A reply whose Comment is not here
 * is dropped, because replies go one level deep and only hang off a thread. */
export function threadsOf(revisionId: string, comments: readonly Comment[]): Thread[] {
	const mine = comments
		.filter((comment) => comment.revisionId === revisionId)
		.sort((a, b) => a.createdAt - b.createdAt)

	const threads = new Map<string, Thread>()
	for (const comment of mine) {
		if (comment.parentId === null) threads.set(comment.id, { comment, replies: [] })
	}
	for (const comment of mine) {
		if (comment.parentId !== null) threads.get(comment.parentId)?.replies.push(comment)
	}

	return [...threads.values()]
}

/** Items that share a moment keep this order, so a Revision starts before the
 * Version it was started with. */
const rank: Record<TimelineItem['kind'], number> = {
	started: 0,
	version: 1,
	thread: 2,
	submitted: 3,
	decided: 4,
}

export function revisionTimeline(
	revision: Revision,
	versions: readonly Version[],
	threads: readonly Thread[],
): TimelineItem[] {
	const items: TimelineItem[] = [
		{ kind: 'started', at: revision.createdAt, author: revision.author },
		...versions
			.filter((version) => version.revisionId === revision.id)
			.map((version) => ({ kind: 'version' as const, at: version.createdAt, version })),
		...threads.map((thread) => ({
			kind: 'thread' as const,
			at: thread.comment.createdAt,
			thread,
		})),
	]

	if (revision.submittedAt !== null) {
		items.push({ kind: 'submitted', at: revision.submittedAt })
	}
	if (
		revision.decidedAt !== null &&
		(revision.state === 'accepted' || revision.state === 'declined')
	) {
		items.push({
			kind: 'decided',
			at: revision.decidedAt,
			state: revision.state,
			by: revision.decidedBy,
		})
	}

	return items.sort((a, b) => a.at - b.at || rank[a.kind] - rank[b.kind])
}
