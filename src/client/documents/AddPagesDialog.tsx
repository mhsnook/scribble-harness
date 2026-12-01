import { useState } from 'react'

import { Button } from '../components/Button'
import { Dialog } from '../components/Dialog'

/** Asks where images added to an open document go in its order. */

type Where = 'end' | 'start' | 'after' | 'before'

export interface AddPagesDialogProps {
	/** The images waiting to be placed. Null keeps the dialog closed. */
	files: readonly File[] | null
	pageCount: number
	/** The place on screen, which the "after" and "before" choices start from. */
	current: number
	/** `after` counts the pages that come before the new ones. */
	onAdd: (after: number) => void
	onCancel: () => void
}

export function AddPagesDialog({
	files,
	pageCount,
	current,
	onAdd,
	onCancel,
}: AddPagesDialogProps) {
	return files === null ? null : (
		// Keyed on the pick, so each drop opens on the default choices rather than
		// the last ones.
		<Placement
			count={files.length}
			current={current}
			key={files.map((file) => file.name).join('\n')}
			onAdd={onAdd}
			onCancel={onCancel}
			pageCount={pageCount}
		/>
	)
}

function Placement({
	count,
	pageCount,
	current,
	onAdd,
	onCancel,
}: Omit<AddPagesDialogProps, 'files'> & { count: number }) {
	const [where, setWhere] = useState<Where>('end')
	const [page, setPage] = useState(String(current))

	const number = Number(page)
	const named = Number.isInteger(number) && number >= 1 && number <= pageCount
	const needsPage = where === 'after' || where === 'before'
	const after =
		where === 'end'
			? pageCount
			: where === 'start'
				? 0
				: where === 'after'
					? number
					: number - 1

	const choice = (value: Where, label: string, withPage = false) => (
		<label className="flex items-center gap-2 text-13 text-ink">
			<input
				checked={where === value}
				className="accent-green"
				name="where"
				onChange={() => setWhere(value)}
				type="radio"
			/>
			{label}
			{withPage ? (
				<input
					aria-label={`${label} page number`}
					className="w-14 rounded border border-edge bg-surface px-1.5 py-0.5 text-13"
					max={pageCount}
					min={1}
					onChange={(event) => setPage(event.target.value)}
					onFocus={() => setWhere(value)}
					type="number"
					value={page}
				/>
			) : null}
		</label>
	)

	return (
		<Dialog
			actions={
				<>
					<Button onClick={onCancel} size="sm" variant="quiet">
						cancel
					</Button>
					<Button
						disabled={needsPage && !named}
						onClick={() => onAdd(after)}
						size="sm"
						variant="accent"
					>
						add {count === 1 ? 'page' : `${count} pages`}
					</Button>
				</>
			}
			onClose={onCancel}
			open
			subtitle={`${count === 1 ? 'One image' : `${count} images`}, in filename order`}
			title="Where do these pages go?"
		>
			<fieldset className="flex flex-col gap-2">
				<legend className="sr-only">Place for the new pages</legend>
				{choice('end', 'At the end')}
				{choice('start', 'At the beginning')}
				{choice('after', 'After page', true)}
				{choice('before', 'Before page', true)}
				{needsPage && !named ? (
					<p className="text-12 text-accent-ink">Pick a page from 1 to {pageCount}.</p>
				) : null}
			</fieldset>
		</Dialog>
	)
}
