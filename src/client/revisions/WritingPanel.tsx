import { useEffect } from 'react'

import { Notice } from '../components/Notice'
import { Panel, PanelHeader, type PanelProps } from '../components/Panel'
import { DraftPanel } from '../draft/DraftPanel'
import { useDraft } from '../draft/useDraft'
import type { DraftStatus } from '../draft/writer'
import type { DraftStore } from '../lib/article'
import { Composer } from './Composer'
import { GuardedButton } from './GuardedButton'

/**
 * Writing in a Revision: the Draft Panel's own editor, over the Revision's copy
 * of the Draft, with a box that saves a Version of it.
 */

export interface WritingPanelProps {
	/** The Revision's copy of the Draft. One store per Revision, because the
	 * editor reads its Blocks once per store. */
	store: DraftStore
	/** Why the Revision takes no writing now, in the guard's sentence. */
	refused: string | null
	onSaveVersion: (message: string, author: string) => Promise<unknown>
	/** Omit when the conversation is open, because its ruling box holds Submit. */
	onSubmit?: () => Promise<unknown>
	/** Why Submit is refused, in the guard's sentence. */
	submitRefused: string | null
	/** Hears why saving a Version and submitting wait, or null when nothing
	 * typed here is still owed — so a Submit outside the Panel waits too. */
	onHold?: (hold: string | null) => void
	divider?: PanelProps['divider']
	grow?: PanelProps['grow']
}

export function WritingPanel({
	store,
	refused,
	onSaveVersion,
	onSubmit,
	submitRefused,
	onHold,
	divider,
	grow,
}: WritingPanelProps) {
	if (refused !== null) {
		return (
			<Panel divider={divider} grow={grow}>
				<PanelHeader title="Writing" />
				<p className="text-13 text-muted">{refused}</p>
			</Panel>
		)
	}

	return (
		<Writing
			divider={divider}
			grow={grow}
			onSaveVersion={onSaveVersion}
			onHold={onHold}
			onSubmit={onSubmit}
			store={store}
			submitRefused={submitRefused}
		/>
	)
}

function Writing({
	store,
	onSaveVersion,
	onSubmit,
	submitRefused,
	onHold,
	divider,
	grow,
}: Omit<WritingPanelProps, 'refused'>) {
	const { blocks, failure, status, attachEditor, touch } = useDraft(store)

	// A Version is read from what the Article Agent holds, and submitting closes
	// writing, so both wait for the last change to land rather than leave it out.
	const hold = holdFor(status)

	useEffect(() => {
		onHold?.(hold)
	}, [hold, onHold])

	// The Panel closing takes its hold with it.
	useEffect(() => () => onHold?.(null), [onHold])

	// The editor reads the Blocks once, so it mounts after they arrive — the
	// same reason `ArticleDraftPanel` waits.
	if (blocks === null) {
		return (
			<Panel divider={divider} grow={grow}>
				<PanelHeader title="Writing" />
				{failure === null ? (
					<p className="text-12 text-faint">Opening the Revision’s copy of the Draft…</p>
				) : (
					<Notice>{failure}</Notice>
				)}
			</Panel>
		)
	}

	return (
		<DraftPanel
			actions={
				<div className="flex flex-col gap-2.5 border-t border-rule pt-2.5">
					<Composer
						failure="The Version was not saved."
						hold={hold}
						label="What changed in this Version"
						onSend={onSaveVersion}
						placeholder="What changed, in one line"
						send="save a Version"
					/>
					{onSubmit === undefined ? null : (
						<GuardedButton
							failure="The Revision was not submitted."
							label="submit for the Team to read"
							named={false}
							refused={submitRefused ?? hold}
							write={onSubmit}
						/>
					)}
				</div>
			}
			blocks={blocks}
			divider={divider}
			grow={grow}
			onAttach={attachEditor}
			onChange={touch}
			status={status}
			title="Writing"
		/>
	)
}

/** Why saving a Version or submitting waits on the writing, or null. A save
 * that failed is still owed, so it holds them as one in flight does. */
export function holdFor(status: DraftStatus): string | null {
	switch (status.state) {
		case 'clean':
			return null
		case 'failed':
			return 'Your last change did not save. Keep typing to try again.'
		default:
			return 'Waiting for your last change to save.'
	}
}
