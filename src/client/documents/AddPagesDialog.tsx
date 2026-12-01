import { useState } from 'react'

import { Button } from '../components/Button'
import { Dialog } from '../components/Dialog'

/** Asks where images added to an open document go in its order. */

type Where = 'end' | 'start' | 'after' | 'before'

export interface AddPagesDialogProps {
	/** The images waiting to be placed. Null keeps the dialog closed. */
	files: readonly File[] | null
	/** Every page key, in reading order. */
	keys: readonly number[]
	/** The place on screen, which the "after" and "before" choices start from. */
	current: number
	/** The key of the page the new ones go after, or null to put them first. */
	onAdd: (afterPage: number | null) => void
	onCancel: () => void
}

export function AddPagesDialog({
	files,
	keys,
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
			keys={keys}
			onCancel={onCancel}
		/>
	)
}

function Placement({
	count,
	keys,
	current,
	onAdd,
	onCancel,
}: Omit<AddPagesDialogProps, 'files'> & { count: number }) {
	const pageCount = keys.length
	const [where, setWhere] = useState<Where>('end')
	const [page, setPage] = useState(String(current))

	const number = Number(page)
	const named = Number.isInteger(number) && number >= 1 && number <= pageCount
	const needsPage = where === 'after' || where === 'before'
	// Places become a key here, at the edge, because the server anchors on keys.
	const afterPage = {
		end: keys.at(-1) ?? null,
		start: null,
		after: keys[number - 1] ?? null,
		before: number > 1 ? (keys[number - 2] ?? null) : null,
	}[where]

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
						onClick={() => onAdd(afterPage)}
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
