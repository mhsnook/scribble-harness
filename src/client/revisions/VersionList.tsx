import type { Version } from '../../shared/revision'
import { Check } from '../components/Check'
import { EmptySlot } from '../components/Field'
import { Skeleton } from '../components/Skeleton'
import { cx } from '../lib/cx'
import { dateAndTime } from '../lib/when'

/**
 * One line's Versions, newest first. Choosing a Version opens it; ticking a
 * second one beside it opens the Redline between the two.
 */

export interface VersionListProps {
	/** Newest first. Null while the list is unread. */
	versions: Version[] | null
	numbers: ReadonlyMap<string, number>
	/** The Versions open on the right: one to read, two to compare. */
	picked: readonly string[]
	/** Open this Version alone. */
	onOpen: (oid: string) => void
	/** Tick or untick it, to compare it with the one already open. */
	onTick: (oid: string) => void
	/** What the list says when it holds nothing. */
	empty: string
	className?: string
}

export function VersionList({
	versions,
	numbers,
	picked,
	onOpen,
	onTick,
	empty,
	className,
}: VersionListProps) {
	if (versions === null) {
		return (
			<div className={cx('flex flex-col gap-2', className)}>
				<Skeleton className="w-full" label="Opening the Versions" />
				<Skeleton className="w-2/3" label="Opening the Versions" />
			</div>
		)
	}

	if (versions.length === 0) return <EmptySlot className={className}>{empty}</EmptySlot>

	return (
		<ol aria-label="Versions" className={cx('flex flex-col', className)}>
			{versions.map((version) => {
				const number = numbers.get(version.oid)
				const on = picked.includes(version.oid)

				return (
					<li
						key={version.oid}
						className={cx(
							'flex items-start gap-2 rounded-md border px-2 py-1.5',
							on ? 'border-edge bg-surface' : 'border-transparent',
						)}
					>
						<Check
							checked={on}
							label={`Compare Version ${number}`}
							onChange={() => onTick(version.oid)}
						/>
						<button
							aria-current={on && picked.length === 1 ? 'true' : undefined}
							className="flex min-w-0 flex-1 flex-col gap-0.5 text-left"
							onClick={() => onOpen(version.oid)}
							type="button"
						>
							<span className="flex items-baseline gap-2">
								<span className="shrink-0 font-mono text-11 text-muted">{`Version ${number}`}</span>
								<span className="min-w-0 truncate text-13 text-ink">
									{version.message}
								</span>
							</span>
							<span className="text-11 text-faint">
								{`${version.author} · ${dateAndTime(version.createdAt)}`}
								{version.acceptedRevisionId === null ? '' : ' · Accepting wrote this'}
							</span>
						</button>
					</li>
				)
			})}
		</ol>
	)
}

/**
 * Which Versions are open after one is ticked. A third tick replaces the older
 * of the two, so a tick always lands somewhere.
 */
export function nextPicked(picked: readonly string[], oid: string): string[] {
	if (picked.includes(oid)) return picked.filter((held) => held !== oid)

	return [...picked, oid].slice(-2)
}
