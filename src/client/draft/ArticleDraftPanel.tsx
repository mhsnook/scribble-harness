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
import type { DraftStatus } from './writer'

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
	const { blocks, failure, status, attachEditor, touch, halt } = useDraft(article.draft)
	const merged = useAcceptedSinceRead(article, blocks !== null)

	// The Panel stops saving once Accepting has written the Draft, because its
	// next save would write the paragraphs typed here over the merged ones —
	// `docs/revisions.md`, "Accepting".
	useEffect(() => {
		if (merged !== null) halt()
	}, [merged, halt])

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
					<MergedNotice merged={merged} onReadAgain={onReadAgain} status={status} />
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
			readOnly={merged !== null}
			status={status}
		/>
	)
}

type Merged = { title: string | null }

/**
 * The newest Version that Accepting wrote after this Panel read the Draft, or
 * null. The Versions already there when the Blocks arrived are the baseline, so
 * only a merge that lands while the Panel is open counts.
 */
function useAcceptedSinceRead(article: Article, read: boolean): Merged | null {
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
	const [baseline, setBaseline] = useState<ReadonlySet<string> | null>(null)

	const merges = rows.data.filter((row: VersionRow) => row.accepted_revision_id !== null)
	if (baseline === null && read && rows.isReady) {
		setBaseline(new Set(merges.map((row) => row.oid)))
	}

	const newer =
		baseline === null ? undefined : merges.findLast((row) => !baseline.has(row.oid))
	if (newer === undefined) return null

	const revision = revisions.data.find(
		(row: RevisionRow) => row.id === newer.accepted_revision_id,
	)

	return { title: revision?.title ?? null }
}

function MergedNotice({
	merged,
	status,
	onReadAgain,
}: {
	merged: Merged
	status: DraftStatus
	onReadAgain: () => void
}) {
	const what =
		merged.title === null
			? 'A Revision was Accepted'
			: `Revision “${merged.title}” was Accepted`
	// `clean` is the one state in which nothing typed here is still owed.
	const unsaved = status.state !== 'clean'

	return (
		<div className="flex flex-col items-start gap-2">
			<Notice>
				{`${what}, and the Draft changed. This copy no longer saves, so read the Draft again to keep writing.`}
				{unsaved
					? ' What you typed since the last save is not in the Draft and will be gone: copy it first if you want it.'
					: null}
			</Notice>
			<Button onClick={onReadAgain} size="sm">
				read the Draft again
			</Button>
		</div>
	)
}
