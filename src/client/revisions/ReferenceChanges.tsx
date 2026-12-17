import type { Reference } from '../../shared/plan/schema'
import type { ReferenceChanges as Changes } from '../../shared/version'
import { MetaLabel } from '../components/MetaLabel'
import { ReferenceCard } from '../components/ReferenceCard'
import { cx } from '../lib/cx'

/** The References one side of a Redline added, removed or changed. */
export function ReferenceChanges({
	changes,
	className,
}: {
	changes: Changes
	className?: string
}) {
	const count = changes.added.length + changes.removed.length + changes.changed.length

	return (
		<section aria-label="References" className={cx('flex flex-col gap-2', className)}>
			<MetaLabel count={count}>References</MetaLabel>
			{count === 0 ? (
				<p className="text-12 text-faint">Both sides hold the same References.</p>
			) : null}
			<Group label="added" references={changes.added} />
			<Group label="removed" references={changes.removed} />
			<Group label="changed" references={changes.changed.map((change) => change.after)} />
		</section>
	)
}

function Group({ label, references }: { label: string; references: Reference[] }) {
	if (references.length === 0) return null

	return (
		<div className="flex flex-col gap-1.5">
			<p className="label-meta">{label}</p>
			{references.map((reference) => (
				<ReferenceCard key={reference.id} compact offer={reference} variant="reference" />
			))}
		</div>
	)
}

/** Every Reference a Version holds. */
export function ReferenceListing({
	references,
	className,
}: {
	references: Reference[]
	className?: string
}) {
	return (
		<section aria-label="References" className={cx('flex flex-col gap-2', className)}>
			<MetaLabel count={references.length}>References</MetaLabel>
			{references.length === 0 ? (
				<p className="text-12 text-faint">This Version holds no References.</p>
			) : null}
			{references.map((reference) => (
				<ReferenceCard key={reference.id} compact offer={reference} variant="reference" />
			))}
		</section>
	)
}
