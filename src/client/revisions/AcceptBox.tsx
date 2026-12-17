import { type ReactNode, useId } from 'react'

import type { BlockJson } from '../../shared/draft'
import {
	acceptBlockers,
	cannotAccept,
	cannotDecline,
	cannotRestore,
	cannotSubmit,
	cannotWithdraw,
	type Comment,
	type Revision,
} from '../../shared/revision'
import type { AcceptPreview } from '../../shared/revisions-rpc'
import type { Conflict, Picks, Side } from '../../shared/version'
import { Button } from '../components/Button'
import { Loading } from '../components/Loading'
import { MetaLabel } from '../components/MetaLabel'
import { Notice } from '../components/Notice'
import { cx } from '../lib/cx'
import { dateAndTime } from '../lib/when'
import { BlockView } from './BlockView'
import { GuardedButton } from './GuardedButton'
import type { Read } from './store'

/**
 * The box that rules on a Revision: what stops it being Accepted, each in its
 * own sentence, a pick for every Conflict, and the buttons its state allows. A
 * button the guards refuse stays on screen and says why — `docs/ui.md`, "A card
 * the writer cannot Accept explains itself".
 */

/** The moves a Revision's state allows, wired to the Article Agent. */
export type RulingActions = {
	submit: () => Promise<unknown>
	withdraw: () => Promise<unknown>
	accept: (picks: Picks, author: string) => Promise<unknown>
	decline: (author: string) => Promise<unknown>
	restore: () => Promise<unknown>
}

export interface AcceptBoxProps {
	revision: Revision
	/** What Accepting would do, read with no picks. */
	preview: Read<AcceptPreview>
	comments: readonly Comment[]
	picks: Picks
	onPick: (blockId: string, side: Side) => void
	/** "¶3", for a Conflict's paragraph. */
	place: (blockId: string) => string
	/** "Version 4", for the Version Accepting wrote. */
	versionName: (oid: string) => string
	actions: RulingActions
	/** Why Submit waits on writing not yet saved, or null. */
	submitHold?: string | null
}

export function AcceptBox({
	revision,
	preview,
	comments,
	picks,
	onPick,
	place,
	versionName,
	actions,
	submitHold = null,
}: AcceptBoxProps) {
	return (
		<section
			aria-label="Ruling on this Revision"
			className="flex flex-col gap-3 rounded-lg border border-edge bg-surface p-3"
		>
			{revision.state === 'accepted' ? (
				<p className="text-13 text-ink">
					{`Accepted by ${ruledBy(revision)}. `}
					{revision.mergedOid === null
						? null
						: `Accepting wrote ${versionName(revision.mergedOid)} of the Draft.`}
				</p>
			) : null}

			{revision.state === 'declined' ? (
				<>
					<p className="text-13 text-ink">
						{`Declined by ${ruledBy(revision)}. The Draft did not change.`}
					</p>
					<div className="flex flex-wrap gap-1.5">
						<GuardedButton
							failure="The Revision was not restored."
							label="restore"
							named={false}
							refused={cannotRestore(revision)}
							write={actions.restore}
						/>
					</div>
				</>
			) : null}

			{revision.state === 'drafting' ? (
				<>
					<p className="text-13 text-ink">
						Being written. Submit it when it is ready for the Team to read.
					</p>
					<div className="flex flex-wrap items-start gap-1.5">
						<GuardedButton
							failure="The Revision was not submitted."
							label="submit"
							named={false}
							refused={cannotSubmit(revision) ?? submitHold}
							write={actions.submit}
						/>
						<DeclineButton actions={actions} revision={revision} />
					</div>
				</>
			) : null}

			{revision.state === 'submitted' ? (
				<Submitted
					actions={actions}
					comments={comments}
					onPick={onPick}
					picks={picks}
					place={place}
					preview={preview}
					revision={revision}
				/>
			) : null}
		</section>
	)
}

function Submitted({
	revision,
	preview,
	comments,
	picks,
	onPick,
	place,
	actions,
}: Omit<AcceptBoxProps, 'versionName'>) {
	const blockersId = useId()

	if (preview.state === 'reading')
		return <Loading>Checking what Accepting would do…</Loading>
	if (preview.state === 'failed') return <Notice>{preview.failure}</Notice>

	const { conflicts, draftUnsaved } = preview.value
	const picked = conflicts.map((conflict) => ({
		...conflict,
		pick: picks[conflict.blockId] ?? null,
	}))
	const blockers = acceptBlockers(revision, comments, { ok: false, conflicts: picked })

	return (
		<>
			{blockers.length === 0 ? (
				<p className="text-13 text-ink">Nothing stops Accepting this Revision.</p>
			) : (
				<div className="flex flex-col gap-1">
					<MetaLabel count={blockers.length}>Before it can be Accepted</MetaLabel>
					<ul
						className="flex list-disc flex-col gap-1 pl-4 text-13 text-ink"
						id={blockersId}
					>
						{blockers.map((blocker) => (
							<li
								key={
									blocker.kind === 'state'
										? 'state'
										: blocker.kind === 'conflict'
											? blocker.conflict.blockId
											: blocker.comment.id
								}
							>
								{blocker.kind === 'conflict'
									? `${place(blocker.conflict.blockId)}: ${blocker.reason}`
									: blocker.reason}
							</li>
						))}
					</ul>
				</div>
			)}

			{picked.length === 0 ? null : (
				<div className="flex flex-col gap-2.5">
					{picked.map((conflict) => (
						<ConflictPick
							key={conflict.blockId}
							conflict={conflict}
							onPick={(side) => onPick(conflict.blockId, side)}
							place={place(conflict.blockId)}
						/>
					))}
				</div>
			)}

			{draftUnsaved ? (
				<p className="text-12 text-muted">
					The Draft has changes that are in no Version yet. Accepting saves a Version of
					the Draft first, so nothing typed since is lost.
				</p>
			) : null}

			<div className="flex flex-wrap items-start gap-1.5">
				<GuardedButton
					accent
					describedBy={blockers.length === 0 ? undefined : blockersId}
					failure="The Revision was not Accepted."
					label="Accept"
					refused={
						cannotAccept(revision) ??
						(blockers.length === 0 ? null : 'Accepting waits on the list above.')
					}
					write={(author) => actions.accept(picks, author)}
				/>
				<GuardedButton
					failure="The Revision was not withdrawn."
					label="withdraw"
					named={false}
					quiet
					refused={cannotWithdraw(revision)}
					write={actions.withdraw}
				/>
				<DeclineButton actions={actions} revision={revision} />
			</div>
		</>
	)
}

/** Who ruled on a Revision, and when: "Priya, 17 dec, 10:59". */
function ruledBy(revision: Revision): string {
	return `${revision.decidedBy ?? 'someone'}, ${dateAndTime(revision.decidedAt ?? revision.updatedAt)}`
}

function DeclineButton({
	revision,
	actions,
}: {
	revision: Revision
	actions: RulingActions
}) {
	return (
		<GuardedButton
			failure="The Revision was not declined."
			label="decline"
			quiet
			refused={cannotDecline(revision)}
			write={actions.decline}
		/>
	)
}

const conflictWords: Record<Conflict['kind'], string> = {
	'changed-on-both': 'The Draft and this Revision both changed this paragraph.',
	'removed-in-draft': 'The Draft removed this paragraph, and this Revision changed it.',
	'removed-in-revision':
		'This Revision removed this paragraph, and the Draft changed it.',
}

function ConflictPick({
	conflict,
	place,
	onPick,
}: {
	conflict: Conflict
	place: string
	onPick: (side: Side) => void
}) {
	return (
		<div
			aria-label={`Conflict at ${place}`}
			className="flex flex-col gap-1.5 rounded-md border border-rule bg-sunk p-2"
			role="group"
		>
			<p className="label-meta">{`Conflict · ${place}`}</p>
			<p className="text-12 text-muted">{conflictWords[conflict.kind]}</p>
			<ConflictSide
				json={conflict.draft}
				label="keep the Draft’s"
				onPick={() => onPick('draft')}
				picked={conflict.pick === 'draft'}
			/>
			<ConflictSide
				json={conflict.revision}
				label="keep this Revision’s"
				onPick={() => onPick('revision')}
				picked={conflict.pick === 'revision'}
			/>
		</div>
	)
}

function ConflictSide({
	label,
	json,
	picked,
	onPick,
}: {
	label: string
	json: BlockJson | null
	picked: boolean
	onPick: () => void
}) {
	const shown: ReactNode =
		json === null ? (
			<p className="font-sans text-12 text-muted">Removes the paragraph.</p>
		) : (
			<BlockView json={json} />
		)

	return (
		<div
			className={cx(
				'flex flex-col gap-1 rounded-md border bg-surface p-2',
				picked ? 'border-green ring-1 ring-green' : 'border-edge',
			)}
		>
			<Button className="self-start" onClick={onPick} pressed={picked} size="sm">
				{label}
			</Button>
			<div className="prose-draft text-13 [&>*]:mt-0">{shown}</div>
		</div>
	)
}
