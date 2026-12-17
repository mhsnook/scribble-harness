import { useLiveQuery } from '@tanstack/react-db'
import { useEffect, useState } from 'react'

import type { RevisionRow, VersionRow } from '../../shared/revision-sync'
import { Button } from '../components/Button'
import { Notice } from '../components/Notice'
import { Panel, PanelHeader, type PanelProps } from '../components/Panel'
import { type Article, useArticle } from '../lib/article'
import { useMarginNotes } from '../notes/useMarginNotes'
import { DraftPanel } from './DraftPanel'
import { useDraft } from './useDraft'

/** Drives `DraftPanel` from the connection the `ArticleProvider` holds. */

export interface ArticleDraftPanelProps {
	divider?: PanelProps['divider']
	/** This Panel's share of the Panel row — `panelShare`. */
	grow?: PanelProps['grow']
	className?: string
}

/**
 * Reading the Draft again mounts a fresh `useDraft`, because the editor reads
 * its Blocks once, when it is built.
 */
export function ArticleDraftPanel(props: ArticleDraftPanelProps) {
	const [reading, setReading] = useState(0)

	return (
		<DraftReading
			key={reading}
			{...props}
			onReadAgain={() => setReading((held) => held + 1)}
		/>
	)
}

function DraftReading({
	divider,
	grow,
	className,
	onReadAgain,
}: ArticleDraftPanelProps & { onReadAgain: () => void }) {
	const article = useArticle()
	const { blocks, landedOids, failure, status, attachEditor, touch, finish } = useDraft(
		article.draft,
	)
	const merged = useAcceptedSinceRead(article, landedOids)

	// Once Accepting has written the Draft, the Panel sends what is owed and then
	// stops saving, because its copy is no longer the Draft as it stands. The
	// late save is safe, because the merge lets the writer's text win where both
	// changed a paragraph — `docs/revisions.md`, "Accepting".
	const heard = merged !== null
	const [finished, setFinished] = useState<Finished>('saving')
	useEffect(() => {
		if (!heard) return
		let live = true
		void finish().then((saved) => {
			if (live) setFinished(saved ? 'saved' : 'unsaved')
		})
		return () => {
			live = false
		}
	}, [heard, finish])

	// Reuses the Draft's own Notice to show a margin ruling's failure, because it
	// fails the same way one made in the Notes Panel does.
	const [refused, setRefused] = useState<string | null>(null)
	const margin = useMarginNotes(setRefused)

	// The editor is built from the Blocks and reads them once, so it mounts
	// after they arrive rather than being filled in afterwards. Loading it late
	// would push the whole Draft onto the undo stack and schedule a save of
	// what had just been read.
	if (blocks === null) {
		return (
			<Panel className={className} divider={divider} grow={grow}>
				<PanelHeader title="Draft" />
				{failure === null ? (
					<p className="text-12 text-faint">Opening the Draft…</p>
				) : (
					<Notice>{failure}</Notice>
				)}
			</Panel>
		)
	}

	return (
		<DraftPanel
			actions={
				merged === null ? null : (
					<MergedNotice finished={finished} merged={merged} onReadAgain={onReadAgain} />
				)
			}
			anchored={margin.blockIds}
			blocks={blocks}
			className={className}
			divider={divider}
			failure={refused}
			grow={grow}
			noteActions={margin.actions}
			notes={margin.notes}
			onAttach={attachEditor}
			onChange={touch}
			readOnly={heard}
			status={status}
		/>
	)
}

type Merged = { title: string | null }

/** Where the typing owed when an Accept landed got to. */
type Finished = 'saving' | 'saved' | 'unsaved'

/**
 * The newest Accept whose merge is not written into the Blocks this Panel read,
 * or null. `landedOids` comes with the Blocks in one read, so an Accept that
 * landed before the read counts as held whichever socket brings its `version`
 * row first.
 */
function useAcceptedSinceRead(
	article: Article,
	landedOids: readonly string[] | null,
): Merged | null {
	const { sync } = article
	const rows = useLiveQuery(
		(q) => q.from({ version: sync.version }).orderBy(({ version }) => version.seq),
		[sync.version],
	)
	// Queried live rather than read with `get`, because a collection nobody
	// subscribes to is not synced, so its rows would never arrive.
	const revisions = useLiveQuery(
		(q) => q.from({ revision: sync.revision }),
		[sync.revision],
	)

	if (landedOids === null) return null
	const newer = rows.data.findLast(
		(row: VersionRow) =>
			row.accepted_revision_id !== null && !landedOids.includes(row.oid),
	)
	if (newer === undefined) return null

	const revision = revisions.data.find(
		(row: RevisionRow) => row.id === newer.accepted_revision_id,
	)

	return { title: revision?.title ?? null }
}

function MergedNotice({
	merged,
	finished,
	onReadAgain,
}: {
	merged: Merged
	finished: Finished
	onReadAgain: () => void
}) {
	const what =
		merged.title === null
			? 'A Revision was Accepted'
			: `Revision “${merged.title}” was Accepted`
	const typing = {
		saving: 'Saving what you typed here…',
		saved: 'What you typed here is saved.',
		unsaved:
			'Your last change did not save, so it is not in the Draft: copy it before you read the Draft again.',
	}[finished]

	return (
		<div className="flex flex-col items-start gap-2">
			<Notice>
				{`${what}, and the Draft changed. ${typing} This copy no longer saves, so read the Draft again to keep writing.`}
			</Notice>
			<Button disabled={finished === 'saving'} onClick={onReadAgain} size="sm">
				read the Draft again
			</Button>
		</div>
	)
}
