import type { ReactNode } from 'react'

import type { Reference } from '../../shared/plan/schema'
import type { Comment, Revision } from '../../shared/revision'
import { MetaLabel } from '../components/MetaLabel'
import { dateAndTime } from '../lib/when'
import type { CommentActions } from './comments'
import { CommentThread } from './CommentThread'
import { Composer } from './Composer'
import type { TimelineItem } from './timeline'

/**
 * The conversation: the description, then one timeline in time order, and the
 * box that rules. Its composer, for a Comment on the whole Revision, is
 * `ConversationComposer`, kept at the Panel's foot.
 */

export interface ConversationProps {
	revision: Revision
	timeline: readonly TimelineItem[]
	/** "Version 2", by oid. */
	versionName: (oid: string) => string
	/** Where a Comment points: "¶3", "the whole Revision". */
	place: (comment: Comment) => string
	references: Reference[] | null
	/** Why no Comment can be written — the Revision is Accepted. */
	refused: string | null
	commentActions: CommentActions
	/** The box that rules, drawn after the timeline. */
	ruling: ReactNode
}

export function Conversation({
	revision,
	timeline,
	versionName,
	place,
	references,
	refused,
	commentActions,
	ruling,
}: ConversationProps) {
	return (
		<div className="flex flex-col gap-3.5">
			<section aria-label="Description" className="flex flex-col gap-1">
				<MetaLabel>{`${revision.author} started it`}</MetaLabel>
				<p className="text-13 leading-relaxed whitespace-pre-line text-ink">
					{revision.description ?? (
						<span className="text-muted">
							No description. The Redline says what it changes.
						</span>
					)}
				</p>
			</section>

			<ol
				aria-label="What happened"
				className="flex flex-col gap-2.5 border-l border-rule pl-3"
			>
				{timeline.map((item) => (
					<li key={itemKey(item)}>
						{item.kind === 'thread' ? (
							<CommentThread
								actions={commentActions}
								foldResolved
								place={place(item.thread.comment)}
								references={references}
								refused={refused}
								thread={item.thread}
							/>
						) : (
							<Event item={item} versionName={versionName} />
						)}
					</li>
				))}
			</ol>

			{ruling}
		</div>
	)
}

export function ConversationComposer({
	refused,
	onComment,
}: {
	refused: string | null
	onComment: (body: string, author: string) => Promise<unknown>
}) {
	// A refused composer would be one more control that does nothing, so the
	// sentence that says why takes its place.
	if (refused !== null) {
		return (
			<p
				className="shrink-0 border-t border-edge p-3 text-12 text-muted"
				data-composer=""
			>
				{refused}
			</p>
		)
	}

	return (
		<div className="shrink-0 border-t border-edge p-3" data-composer="">
			<Composer
				failure="The Comment was not sent."
				label="Comment on the whole Revision"
				onSend={onComment}
				placeholder="Comment on the whole Revision"
				send="comment"
			/>
		</div>
	)
}

function itemKey(item: TimelineItem): string {
	switch (item.kind) {
		case 'version':
			return item.version.oid
		case 'thread':
			return item.thread.comment.id
		default:
			return item.kind
	}
}

/** One line for anything that is not a Comment. */
function Event({
	item,
	versionName,
}: {
	item: Exclude<TimelineItem, { kind: 'thread' }>
	versionName: (oid: string) => string
}) {
	const when = <span className="text-faint">{dateAndTime(item.at)}</span>

	switch (item.kind) {
		case 'started':
			return (
				<p className="text-12 text-muted">
					{`${item.author} started the Revision `}
					{when}
				</p>
			)
		case 'version':
			return (
				<p className="flex flex-col text-12 text-muted">
					<span>
						{`${item.version.author} saved ${versionName(item.version.oid)} `}
						{when}
					</span>
					<span className="text-13 text-ink">{item.version.message}</span>
				</p>
			)
		case 'submitted':
			return (
				<p className="text-12 text-muted">
					{'Submitted for the Team to read '}
					{when}
				</p>
			)
		case 'decided':
			return (
				<p className="text-12 text-muted">
					{`${item.by ?? 'Someone'} ${item.state === 'accepted' ? 'Accepted' : 'Declined'} it `}
					{when}
				</p>
			)
	}
}
