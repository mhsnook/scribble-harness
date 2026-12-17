import { Notice } from '../components/Notice'
import { Panel, PanelHeader, type PanelProps } from '../components/Panel'
import { DraftPanel } from '../draft/DraftPanel'
import { useDraft } from '../draft/useDraft'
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
	divider?: PanelProps['divider']
	grow?: PanelProps['grow']
}

export function WritingPanel({
	store,
	refused,
	onSaveVersion,
	onSubmit,
	submitRefused,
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
	divider,
	grow,
}: Omit<WritingPanelProps, 'refused'>) {
	const { blocks, failure, status, attachEditor, touch } = useDraft(store)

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

	// A Version is read from what the Article Agent holds, so it waits for the
	// last change to land rather than leaving it out.
	const unsaved = status.state === 'pending' || status.state === 'saving'

	return (
		<DraftPanel
			actions={
				<div className="flex flex-col gap-2.5 border-t border-rule pt-2.5">
					<Composer
						failure="The Version was not saved."
						hold={unsaved ? 'Waiting for your last change to save.' : null}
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
							refused={submitRefused}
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
