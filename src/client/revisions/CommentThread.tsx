import { ChevronDown } from 'lucide-react'
import { useState } from 'react'

import type { Reference } from '../../shared/plan/schema'
import type { Comment } from '../../shared/revision'
import { Button } from '../components/Button'
import { Notice } from '../components/Notice'
import { ReferenceCard } from '../components/ReferenceCard'
import { cx } from '../lib/cx'
import { dateAndTime } from '../lib/when'
import type { CommentActions } from './comments'
import { Composer } from './Composer'
import type { Thread } from './timeline'
import { useAction } from './useAction'
import { useAuthorName } from './useAuthorName'

/**
 * One Comment and its replies, drawn the same way in the Redline's margin and in
 * the conversation. A Source request is a Comment that asks what supports a
 * claim, and its author answers it with a Reference from the Plan.
 */

export interface CommentThreadProps {
	thread: Thread
	/** Where it points: "¶3", "the whole Revision". */
	place: string
	/** The Plan's References, to answer a Source request from. Null while unread. */
	references: Reference[] | null
	/** Why nothing more can be written here — the Revision is Accepted. */
	refused: string | null
	actions: CommentActions
	/** Draws a resolved thread as one line until it is opened. */
	foldResolved?: boolean
	className?: string
}

export function CommentThread({
	thread,
	place,
	references,
	refused,
	actions,
	foldResolved = false,
	className,
}: CommentThreadProps) {
	const { comment, replies } = thread
	const resolved = comment.state === 'resolved'
	// Folded only while resolved, so a thread someone reopens unfolds when its
	// row turns open.
	const [unfolded, setUnfolded] = useState(false)
	const folded = foldResolved && resolved && !unfolded

	if (folded) {
		return (
			<button
				aria-expanded={false}
				className={cx(
					'flex w-full items-baseline gap-2 rounded-md px-2 py-1 text-left hover:bg-hush',
					className,
				)}
				onClick={() => setUnfolded(true)}
				type="button"
			>
				<span className="label-meta shrink-0">{`${kindWord(comment)} · resolved`}</span>
				<span className="min-w-0 flex-1 truncate text-12 text-muted line-through">
					{comment.body}
				</span>
			</button>
		)
	}

	return (
		<article
			aria-label={`${kindWord(comment)} from ${comment.author}`}
			className={cx(
				'flex flex-col gap-2 rounded-lg border bg-surface p-2.5',
				comment.type === 'source_request' && !resolved ? 'border-ink/40' : 'border-edge',
				className,
			)}
		>
			<Header
				comment={comment}
				onFold={foldResolved && resolved ? () => setUnfolded(false) : undefined}
				place={place}
			/>
			<Said comment={comment} />

			<Outcome comment={comment} references={references} />

			{replies.length === 0 ? null : (
				<ol className="flex flex-col gap-2 border-l-2 border-rule pl-2.5">
					{replies.map((reply) => (
						<li key={reply.id}>
							<Said comment={reply} />
						</li>
					))}
				</ol>
			)}

			{refused === null ? (
				<Controls actions={actions} comment={comment} references={references} />
			) : null}
		</article>
	)
}

function kindWord(comment: Comment): string {
	return comment.type === 'source_request' ? 'Source request' : 'Comment'
}

function Header({
	comment,
	place,
	onFold,
}: {
	comment: Comment
	place: string
	onFold: (() => void) | undefined
}) {
	const words = [
		kindWord(comment),
		place,
		comment.state === 'resolved' ? 'resolved' : null,
	]
		.filter((word) => word !== null)
		.join(' · ')

	if (onFold === undefined) return <p className="label-meta">{words}</p>

	return (
		<button
			aria-expanded
			className="label-meta -m-1 flex items-center gap-1.5 rounded-md p-1 text-left hover:text-ink"
			onClick={onFold}
			type="button"
		>
			<ChevronDown aria-hidden className="size-3.5 shrink-0" />
			{words}
		</button>
	)
}

/** Who said it, when, and what. */
function Said({ comment }: { comment: Comment }) {
	return (
		<div className="flex flex-col gap-0.5">
			<p className="flex items-baseline gap-1.5 text-12">
				<span className="font-medium text-ink">{comment.author}</span>
				<span className="text-faint">{dateAndTime(comment.createdAt)}</span>
			</p>
			<p
				className={cx(
					'text-13 leading-snug whitespace-pre-line text-ink',
					comment.state === 'resolved' && comment.parentId === null && 'text-muted',
				)}
			>
				{comment.body}
			</p>
		</div>
	)
}

/** How a resolved thread ended: the Reference that answered it, or who withdrew
 * or resolved it. */
function Outcome({
	comment,
	references,
}: {
	comment: Comment
	references: Reference[] | null
}) {
	if (comment.state !== 'resolved') return null

	const by = comment.resolvedBy ?? 'someone'

	if (comment.type === 'comment') {
		return <p className="text-12 text-faint">{`Resolved by ${by}.`}</p>
	}

	if (comment.referenceId === null) {
		return <p className="text-12 text-faint">{`Withdrawn by ${by}.`}</p>
	}

	const answer = references?.find((reference) => reference.id === comment.referenceId)

	return (
		<div className="flex flex-col gap-1">
			<p className="text-12 text-faint">{`Answered by ${by} with`}</p>
			{answer === undefined ? (
				<p className="text-12 text-muted">
					{references === null
						? 'a Reference from the Plan.'
						: 'a Reference the Plan no longer holds.'}
				</p>
			) : (
				<ReferenceCard compact offer={answer} variant="reference" />
			)}
		</div>
	)
}

function Controls({
	comment,
	references,
	actions,
}: {
	comment: Comment
	references: Reference[] | null
	actions: CommentActions
}) {
	const { name } = useAuthorName()
	const [replying, setReplying] = useState(false)
	const [answering, setAnswering] = useState(false)

	const asking = comment.type === 'source_request'
	const resolve = useAction(
		asking ? 'The Source request was not withdrawn.' : 'The Comment was not resolved.',
		(author) => actions.resolve(comment, author),
	)
	const reopen = useAction(
		'The Comment was not reopened.',
		() => actions.reopen(comment),
		{
			named: false,
		},
	)
	const answer = useAction(
		'The Source request was not answered.',
		(author, referenceId: string) => actions.answer(comment, referenceId, author),
	)

	const failure = resolve.failure ?? reopen.failure ?? answer.failure
	const busy = resolve.pending || reopen.pending || answer.pending

	if (comment.state === 'resolved') {
		return (
			<>
				<div className="flex flex-wrap gap-1.5">
					<Button
						disabled={busy}
						onClick={() => void reopen.run()}
						size="sm"
						variant="link"
					>
						{reopen.pending ? 'reopening…' : 'reopen'}
					</Button>
				</div>
				{failure === null ? null : <Notice>{failure}</Notice>}
			</>
		)
	}

	// Only the person who asked withdraws a Source request. A name not typed yet
	// may be theirs, so the control shows until the name says otherwise.
	const mayWithdraw = name === null || name === comment.author

	return (
		<>
			<div className="flex flex-wrap gap-1.5">
				{asking ? (
					<Button
						aria-expanded={answering}
						disabled={busy}
						onClick={() => setAnswering((held) => !held)}
						size="sm"
					>
						answer with a Reference
					</Button>
				) : null}
				<Button
					aria-expanded={replying}
					disabled={busy}
					onClick={() => setReplying((held) => !held)}
					size="sm"
					variant={asking ? 'quiet' : 'default'}
				>
					reply
				</Button>
				{!asking || mayWithdraw ? (
					<Button
						disabled={busy}
						onClick={() => void resolve.run()}
						size="sm"
						variant="quiet"
					>
						{asking
							? resolve.pending
								? 'withdrawing…'
								: 'withdraw'
							: resolve.pending
								? 'resolving…'
								: 'resolve'}
					</Button>
				) : null}
			</div>

			{answering ? (
				<AnswerPicker
					onPick={async (referenceId) => {
						if (await answer.run(referenceId)) setAnswering(false)
					}}
					pending={answer.pending}
					references={references}
				/>
			) : null}

			{replying ? (
				<Composer
					failure="The reply was not sent."
					label={`Reply to ${comment.author}`}
					onCancel={() => setReplying(false)}
					onSend={async (body, author) => {
						await actions.reply(comment, body, author)
						setReplying(false)
					}}
					placeholder="Reply"
					send="reply"
				/>
			) : null}

			{resolve.prompt}
			{answer.prompt}
			{failure === null ? null : <Notice>{failure}</Notice>}
		</>
	)
}

/** The Plan's References, each with the control that answers with it. */
function AnswerPicker({
	references,
	pending,
	onPick,
}: {
	references: Reference[] | null
	pending: boolean
	onPick: (referenceId: string) => void
}) {
	if (references === null) return <p className="text-12 text-faint">Opening the Plan…</p>

	if (references.length === 0) {
		return (
			<p className="text-12 text-muted">
				The Plan holds no References yet. Add one in the Plan, then answer here.
			</p>
		)
	}

	return (
		<ul aria-label="References in the Plan" className="flex flex-col gap-1.5">
			{references.map((reference) => (
				<li key={reference.id}>
					<ReferenceCard
						action={
							<Button disabled={pending} onClick={() => onPick(reference.id)} size="sm">
								answer with this
							</Button>
						}
						compact
						offer={reference}
						variant="reference"
					/>
				</li>
			))}
		</ul>
	)
}
