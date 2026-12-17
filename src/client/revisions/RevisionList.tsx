import { Link } from '@tanstack/react-router'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { useState } from 'react'

import type { Revision } from '../../shared/revision'
import { EmptySlot } from '../components/Field'
import { MetaLabel } from '../components/MetaLabel'
import { Skeleton } from '../components/Skeleton'
import { cx } from '../lib/cx'
import { shortDate } from '../lib/when'
import { revisionLink } from './links'
import { versionName } from './numbering'
import { RevisionStateChip } from './RevisionStateChip'

/**
 * The Article's Revisions, grouped so the ones waiting on the Team come first.
 * The Accepted and Declined ones fold away under one line.
 */

export interface RevisionListProps {
	articleId: string
	/** Null while the list is unread. */
	revisions: Revision[] | null
	numbers: ReadonlyMap<string, number>
	className?: string
}

/** Newest change first within a group. */
function newest(revisions: readonly Revision[]): Revision[] {
	return revisions.toSorted((a, b) => b.updatedAt - a.updatedAt)
}

export function RevisionList({
	articleId,
	revisions,
	numbers,
	className,
}: RevisionListProps) {
	const [showDecided, setShowDecided] = useState(false)

	if (revisions === null) {
		return (
			<div className={cx('flex flex-col gap-2', className)}>
				<Skeleton className="w-full" label="Opening the Revisions" />
				<Skeleton className="w-1/2" label="Opening the Revisions" />
			</div>
		)
	}

	if (revisions.length === 0) {
		return (
			<EmptySlot className={className}>
				No Revisions yet. Start one to write changes apart from the Draft.
			</EmptySlot>
		)
	}

	const waiting = newest(revisions.filter((one) => one.state === 'submitted'))
	const writing = newest(revisions.filter((one) => one.state === 'drafting'))
	const decided = newest(
		revisions.filter((one) => one.state === 'accepted' || one.state === 'declined'),
	)

	const group = (label: string, held: Revision[]) =>
		held.length === 0 ? null : (
			<section aria-label={label} className="flex flex-col gap-1">
				<MetaLabel count={held.length}>{label}</MetaLabel>
				<ul className="flex flex-col">
					{held.map((revision) => (
						<RevisionRow
							key={revision.id}
							articleId={articleId}
							numbers={numbers}
							revision={revision}
						/>
					))}
				</ul>
			</section>
		)

	return (
		<div className={cx('flex flex-col gap-3', className)}>
			{group('Waiting on the Team', waiting)}
			{group('Being written', writing)}

			{decided.length === 0 ? null : (
				<section aria-label="Accepted and Declined" className="flex flex-col gap-1">
					<button
						aria-expanded={showDecided}
						className="label-meta flex items-center gap-1 self-start rounded-md hover:text-ink"
						onClick={() => setShowDecided((held) => !held)}
						type="button"
					>
						{showDecided ? (
							<ChevronDown aria-hidden className="size-3.5" />
						) : (
							<ChevronRight aria-hidden className="size-3.5" />
						)}
						{`Accepted and Declined · ${decided.length}`}
					</button>
					{showDecided ? (
						<ul className="flex flex-col">
							{decided.map((revision) => (
								<RevisionRow
									key={revision.id}
									articleId={articleId}
									numbers={numbers}
									revision={revision}
								/>
							))}
						</ul>
					) : null}
				</section>
			)}
		</div>
	)
}

function RevisionRow({
	articleId,
	revision,
	numbers,
}: {
	articleId: string
	revision: Revision
	numbers: ReadonlyMap<string, number>
}) {
	return (
		<li className="border-b border-rule last:border-b-0">
			<Link
				className={cx(
					'flex flex-col gap-0.5 rounded-md px-2 py-1.5 hover:bg-hush',
					revision.state === 'declined' && 'opacity-70',
				)}
				{...revisionLink(articleId, revision.id)}
			>
				<span className="flex items-baseline gap-2">
					<span className="min-w-0 flex-1 truncate text-13 text-ink">
						{revision.title}
					</span>
					<RevisionStateChip state={revision.state} />
				</span>
				<span className="text-11 text-faint">
					{`${revision.author} · from ${versionName(numbers, revision.baseOid)} · ${shortDate(revision.updatedAt)}`}
				</span>
			</Link>
		</li>
	)
}
