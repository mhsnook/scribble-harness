import { useQueryClient } from '@tanstack/react-query'
import { type ReactNode, useState } from 'react'

import {
	cannotComment,
	cannotEditRevision,
	cannotSubmit,
	cannotWrite,
	type Comment,
	type Revision,
} from '../../shared/revision'
import {
	mergeSnapshots,
	type Picks,
	type Redline,
	redline,
	type Snapshot,
} from '../../shared/version'
import { Button, ButtonGroup } from '../components/Button'
import { EmptySlot, InlineInput } from '../components/Field'
import { FrameBody } from '../components/Frame'
import { Loading } from '../components/Loading'
import { Notice } from '../components/Notice'
import { Panel, PanelHeader } from '../components/Panel'
import { Rail } from '../components/Rail'
import { Skeleton } from '../components/Skeleton'
import { TitleBar } from '../components/TitleBar'
import type { DraftStore } from '../lib/article'
import { useMounted } from '../lib/useMounted'
import { AcceptBox, type RulingActions } from './AcceptBox'
import { commentActions, commentPlace, redlineNaming } from './comments'
import { CommentThread } from './CommentThread'
import { Composer } from './Composer'
import { Conversation, ConversationComposer } from './Conversation'
import { AuthorLine } from './NamePrompt'
import { versionName, versionNumbers } from './numbering'
import { type MarginItem, RedlineView } from './RedlineView'
import { ReferenceChanges } from './ReferenceChanges'
import { RevisionStateChip } from './RevisionStateChip'
import {
	draftKey,
	previewKey,
	type Read,
	type RevisionsStore,
	toRead,
	useDraftQuery,
	usePreviewQuery,
	useReadAgainOn,
	useRevisions,
	useSnapshot,
} from './store'
import { revisionTimeline, threadsOf } from './timeline'
import { useAction } from './useAction'
import { firstViews, nextViews, REVISION_VIEWS, type RevisionView } from './views'
import { WritingPanel } from './WritingPanel'

/**
 * One Revision — `docs/revisions.md`, "The screens". Three views side by side,
 * picked in the rail the way the Article screen picks its Panels: writing, the
 * Redline with its Comments in the margin, and the conversation.
 */

export interface RevisionScreenProps {
	revisionId: string
	articleTitle: string | null
	back?: ReactNode
	/** Which views are open. With `onViews` the caller holds them; without, the
	 * screen opens on these and holds them itself. */
	views?: readonly RevisionView[]
	onViews?: (views: RevisionView[]) => void
	/** The Panel row's height, in a story. The app's screen fills the window. */
	bodyClassName?: string
}

export function RevisionScreen({
	revisionId,
	articleTitle,
	back,
	views,
	onViews,
	bodyClassName,
}: RevisionScreenProps) {
	const store = useRevisions()
	const revision = store.revisions?.find((one) => one.id === revisionId)

	return (
		<>
			<TitleBar
				actions={<AuthorLine />}
				back={back}
				subtitle={
					articleTitle ?? <Skeleton className="w-40" label="Opening the Article" />
				}
				title="Revision"
			/>
			{store.revisions === null ? (
				<FrameBody className={bodyClassName}>
					<Loading>Opening the Revision…</Loading>
				</FrameBody>
			) : revision === undefined ? (
				<FrameBody className={bodyClassName}>
					<EmptySlot className="m-6">
						No Revision carries this id. It may belong to another Article.
					</EmptySlot>
				</FrameBody>
			) : (
				<Opened
					bodyClassName={bodyClassName}
					onViews={onViews}
					revision={revision}
					store={store}
					views={views}
				/>
			)}
		</>
	)
}

type Composing = { blockId: string; type: Comment['type'] }

type BaseSide = 'author' | 'accepting'

function Opened({
	revision,
	store,
	views: heldViews,
	onViews,
	bodyClassName,
}: {
	revision: Revision
	store: RevisionsStore
	views?: readonly RevisionView[]
	onViews?: (views: RevisionView[]) => void
	bodyClassName?: string
}) {
	const { actions } = store
	const [ownViews, setOwnViews] = useState<readonly RevisionView[]>(
		() => heldViews ?? firstViews(revision),
	)
	// Held by the caller only when it also hears the toggles; otherwise `views`
	// is where the screen opens.
	const views = onViews !== undefined && heldViews !== undefined ? heldViews : ownViews
	const toggle = (view: RevisionView) => {
		const next = nextViews(views, view)
		setOwnViews(next)
		onViews?.(next)
	}
	// Opens what suits the state a ruling moved the Revision to: writing closes on
	// submit, because the Panel would hold only the sentence saying why. Skipped
	// once the screen has gone, because the person has moved on.
	const mounted = useMounted()
	const openFor = (state: Revision['state']) => {
		if (!mounted()) return
		const next = firstViews({ ...revision, state })
		setOwnViews(next)
		onViews?.(next)
	}

	const [picks, setPicks] = useState<Picks>({})
	const [side, setSide] = useState<BaseSide>('author')
	const [composing, setComposing] = useState<Composing | null>(null)

	const numbers = versionNumbers(store.versions ?? [])
	const nameOf = (oid: string) => versionName(numbers, oid)
	const comments = store.comments ?? []
	const threads = threadsOf(revision.id, comments)
	const timeline = revisionTimeline(revision, store.versions ?? [], threads)

	const base = useSnapshot(revision.baseOid)
	const head = useSnapshot(revision.headOid)

	const accepting = revision.state !== 'accepted'
	const shownSide: BaseSide = accepting ? side : 'author'
	// The Draft is read only while the Redline is drawn against it.
	const draftNow = toRead(
		useDraftQuery(views.includes('redline') && shownSide === 'accepting'),
		'The Draft did not open.',
	)
	const preview = toRead(
		usePreviewQuery(revision.id, revision.state === 'submitted'),
		'Accepting could not be checked.',
	)

	// Both are read again when a row their answer depends on lands: this
	// Revision's threads, its head and state, a Version of the Draft, or the
	// Plan's References. The Draft's own typing syncs no row, so coming back to
	// the window and a refused Accept read them again too.
	const readsAgain = [draftKey(store.articleId), previewKey(store.articleId, revision.id)]
	useReadAgainOn(
		JSON.stringify([
			threads.map(({ comment, replies }) => [comment.id, comment.state, replies.length]),
			revision.headOid,
			revision.state,
			(store.versions ?? [])
				.filter((one) => one.revisionId === null)
				.map((one) => one.oid),
			store.references,
		]),
		readsAgain,
	)
	const client = useQueryClient()

	// Paragraphs are numbered by where the author's Redline draws them, so a
	// Comment's "¶3" reads the same whichever side the Redline is drawn against.
	const authorRedline =
		base.state === 'read' && head.state === 'read'
			? redline(base.value, head.value)
			: null
	const naming =
		authorRedline === null
			? null
			: redlineNaming(authorRedline.entries.map((entry) => entry.blockId))
	const place = (blockId: string) =>
		commentPlace({ kind: 'blocks', blockIds: [blockId] }, naming)
	const placeOf = (comment: Comment) => commentPlace(comment.anchor, naming)

	const refused = cannotComment(revision)
	const onThread = commentActions(actions, revision.id)

	const draftStore = revisionDraftStore(store, revision.id)

	const ruling: RulingActions = {
		submit: async () => {
			await actions.submitRevision(revision.id)
			openFor('submitted')
		},
		withdraw: async () => {
			await actions.withdrawRevision(revision.id)
			openFor('drafting')
		},
		accept: async (held, author) => {
			try {
				await actions.acceptRevision(revision.id, { picks: held, author })
			} catch (error) {
				// Refused most often because the Draft moved since the preview, so
				// the Conflict it names needs a card to pick on.
				for (const queryKey of readsAgain) void client.invalidateQueries({ queryKey })
				throw error
			}
			setPicks({})
		},
		decline: (author) => actions.declineRevision(revision.id, { author }),
		restore: async () => {
			await actions.restoreRevision(revision.id)
			openFor('drafting')
		},
	}
	const [writingHold, setWritingHold] = useState<string | null>(null)

	const addComment = (
		type: Comment['type'],
		blockId: string,
		body: string,
		author: string,
	) =>
		actions.addComment(revision.id, {
			type,
			anchor: { kind: 'blocks', blockIds: [blockId] },
			body,
			author,
		})

	const cards: MarginItem[] = [
		...threads
			.filter((thread) => thread.comment.anchor.kind === 'blocks')
			.map((thread) => ({
				id: thread.comment.id,
				blockIds:
					thread.comment.anchor.kind === 'blocks' ? thread.comment.anchor.blockIds : [],
				card: (
					<CommentThread
						actions={onThread}
						place={placeOf(thread.comment)}
						references={store.references}
						refused={refused}
						thread={thread}
					/>
				),
			})),
		...(composing === null
			? []
			: [
					{
						id: 'composing',
						blockIds: [composing.blockId],
						card: (
							<div className="rounded-lg border border-ink/40 bg-surface p-2.5">
								<p className="label-meta mb-1.5">
									{`${composing.type === 'source_request' ? 'Source request' : 'Comment'} · ${place(composing.blockId)}`}
								</p>
								<Composer
									failure={
										composing.type === 'source_request'
											? 'The Source request was not sent.'
											: 'The Comment was not sent.'
									}
									label={
										composing.type === 'source_request'
											? `What should support ${place(composing.blockId)}`
											: `Comment on ${place(composing.blockId)}`
									}
									onCancel={() => setComposing(null)}
									onSend={async (body, author) => {
										await addComment(composing.type, composing.blockId, body, author)
										setComposing(null)
									}}
									placeholder={
										composing.type === 'source_request'
											? 'Which claim needs a source, and why'
											: 'Comment'
									}
									send={composing.type === 'source_request' ? 'ask' : 'comment'}
								/>
							</div>
						),
					},
				]),
	]

	const open = (view: RevisionView) => views.includes(view)
	const edge = (view: RevisionView) => (views.indexOf(view) > 0 ? 'left' : 'none')

	return (
		<>
			<RevisionHeader
				onToggle={toggle}
				revision={revision}
				store={store}
				versionName={nameOf}
				views={views}
			/>
			<FrameBody className={bodyClassName} row>
				{open('writing') ? (
					<WritingPanel
						key={revision.id}
						divider={edge('writing')}
						grow={2}
						onSaveVersion={(message, author) =>
							actions.saveRevisionVersion(revision.id, { message, author })
						}
						onHold={setWritingHold}
						onSubmit={open('conversation') ? undefined : ruling.submit}
						refused={cannotWrite(revision)}
						store={draftStore}
						submitRefused={cannotSubmit(revision)}
					/>
				) : null}

				{open('redline') ? (
					<Panel divider={edge('redline')} grow={2}>
						<PanelHeader
							actions={
								accepting ? (
									<ButtonGroup label="What the Redline is drawn against">
										<Button
											onClick={() => setSide('author')}
											pressed={side === 'author'}
											size="sm"
										>
											what the author changed
										</Button>
										<Button
											onClick={() => setSide('accepting')}
											pressed={side === 'accepting'}
											size="sm"
										>
											what Accepting would do
										</Button>
									</ButtonGroup>
								) : null
							}
							title="Redline"
						/>
						<p className="text-12 text-faint">
							{shownSide === 'author'
								? `Against ${nameOf(revision.baseOid)} of the Draft, where this Revision started.`
								: 'Against the Draft as it stands, with this Revision merged in.'}
						</p>
						<RedlinePane
							authorRedline={authorRedline}
							base={base}
							cards={cards}
							draftNow={draftNow}
							head={head}
							onAskSource={
								refused === null
									? (blockId) => setComposing({ blockId, type: 'source_request' })
									: undefined
							}
							onComment={
								refused === null
									? (blockId) => setComposing({ blockId, type: 'comment' })
									: undefined
							}
							picks={picks}
							place={place}
							revision={revision}
							side={shownSide}
						/>
					</Panel>
				) : null}

				{open('conversation') ? (
					<Panel divider={edge('conversation')} grow={1} padded={false} variant="sunk">
						<div
							className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto p-3.5"
							data-scroller=""
						>
							<PanelHeader title="Conversation" />
							<Conversation
								commentActions={onThread}
								place={placeOf}
								references={store.references}
								refused={refused}
								revision={revision}
								ruling={
									<AcceptBox
										actions={ruling}
										comments={comments}
										onPick={(blockId, picked) =>
											setPicks((held) => ({ ...held, [blockId]: picked }))
										}
										picks={picks}
										place={place}
										preview={preview}
										revision={revision}
										submitHold={open('writing') ? writingHold : null}
										versionName={nameOf}
									/>
								}
								timeline={timeline}
								versionName={nameOf}
							/>
						</div>
						<ConversationComposer
							onComment={(body, author) =>
								actions.addComment(revision.id, {
									type: 'comment',
									anchor: { kind: 'article' },
									body,
									author,
								})
							}
							refused={refused}
						/>
					</Panel>
				) : null}
			</FrameBody>
		</>
	)
}

/** The Revision's copy of the Draft, as the Draft Panel's store. One per
 * Revision and per seam, because `useDraft` reads its Blocks once per store. */
const draftStores = new WeakMap<RevisionsStore['actions'], Map<string, DraftStore>>()

function revisionDraftStore(store: RevisionsStore, revisionId: string): DraftStore {
	const held = draftStores.get(store.actions) ?? new Map<string, DraftStore>()
	draftStores.set(store.actions, held)

	const found = held.get(revisionId)
	if (found !== undefined) return found

	const made: DraftStore = {
		listBlocks: () => store.actions.listRevisionBlocks(revisionId),
		// No Accept is ever written into a Revision's copy of the Draft.
		openDraft: async () => ({
			blocks: await store.actions.listRevisionBlocks(revisionId),
			landedOids: [],
		}),
		saveBlocks: (change) => store.actions.saveRevisionBlocks(revisionId, change),
	}
	held.set(revisionId, made)

	return made
}

function RevisionHeader({
	revision,
	store,
	views,
	onToggle,
	versionName: nameOf,
}: {
	revision: Revision
	store: RevisionsStore
	views: readonly RevisionView[]
	onToggle: (view: RevisionView) => void
	versionName: (oid: string) => string
}) {
	const refused = cannotEditRevision(revision)

	return (
		<div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-rule bg-surface px-4 py-2.5">
			<RevisionStateChip state={revision.state} />
			<div className="flex min-w-0 flex-1 flex-col gap-0.5">
				{refused === null ? (
					<TitleEdit revision={revision} store={store} />
				) : (
					<h3 className="truncate text-15 font-medium text-ink">{revision.title}</h3>
				)}
				<p className="text-12 text-faint">
					{`${revision.author} · started from ${nameOf(revision.baseOid)} of the Draft`}
					{revision.headOid === null
						? ' · no Version of its own yet'
						: ` · newest is ${nameOf(revision.headOid)} of this Revision`}
				</p>
			</div>
			<Rail items={REVISION_VIEWS} label="Visible views" on={views} onPick={onToggle} />
		</div>
	)
}

/** The title, typed in place. It is written when the field loses focus or the
 * author presses Enter, and the field goes back to the stored title on Escape. */
function TitleEdit({ revision, store }: { revision: Revision; store: RevisionsStore }) {
	const [typed, setTyped] = useState<string | null>(null)
	const edit = useAction(
		'The title was not changed.',
		(_author, title: string) => store.actions.editRevision(revision.id, { title }),
		{ named: false },
	)

	const commit = async () => {
		// Enter and then leaving the field would otherwise send the title twice.
		if (typed === null || edit.pending) return
		const title = typed.trim()
		if (title === '' || title === revision.title) {
			setTyped(null)
			return
		}
		if (await edit.run(title)) setTyped(null)
	}

	return (
		<>
			<InlineInput
				className="text-15 font-medium"
				label="Revision title"
				onBlur={() => void commit()}
				onChange={setTyped}
				onKeyDown={(event) => {
					if (event.key === 'Enter') void commit()
					if (event.key === 'Escape') setTyped(null)
				}}
				value={typed ?? revision.title}
			/>
			{edit.failure === null ? null : <Notice>{edit.failure}</Notice>}
		</>
	)
}

/** The Redline against the chosen side, once the snapshots it reads have
 * arrived. */
function RedlinePane({
	revision,
	authorRedline,
	side,
	base,
	head,
	draftNow,
	picks,
	place,
	cards,
	onComment,
	onAskSource,
}: {
	revision: Revision
	/** What the author changed, drawn once the base and head are read. */
	authorRedline: Redline | null
	side: BaseSide
	base: Read<Snapshot>
	head: Read<Snapshot>
	draftNow: Read<Snapshot>
	picks: Picks
	place: (blockId: string) => string
	cards: readonly MarginItem[]
	onComment?: (blockId: string) => void
	onAskSource?: (blockId: string) => void
}) {
	if (revision.headOid === null) {
		return (
			<EmptySlot>
				This Revision has no Version yet, so there is nothing to compare. Save one in
				Writing.
			</EmptySlot>
		)
	}

	const reads = side === 'author' ? [base, head] : [base, head, draftNow]
	const failed = reads.find((read) => read.state === 'failed')
	if (failed?.state === 'failed') return <Notice>{failed.failure}</Notice>
	if (base.state !== 'read' || head.state !== 'read' || authorRedline === null)
		return <Loading>Opening the Redline…</Loading>

	if (side === 'author') {
		return (
			<>
				<RedlineView
					cards={cards}
					onAskSource={onAskSource}
					onComment={onComment}
					place={place}
					redline={authorRedline}
				/>
				<ReferenceChanges changes={authorRedline.references} />
			</>
		)
	}

	if (draftNow.state !== 'read') return <Loading>Opening the Draft…</Loading>

	// The merge needs a side for every Conflict, so one nobody has picked is drawn
	// with this Revision's side and says so in its label.
	const input = { base: base.value, draft: draftNow.value, revision: head.value }
	const first = mergeSnapshots(input, picks)
	const shown: Picks = { ...picks }
	for (const conflict of first.conflicts) shown[conflict.blockId] ??= 'revision'
	const merged = first.ok ? first : mergeSnapshots(input, shown)
	if (!merged.ok) return <Notice>The merge could not be drawn.</Notice>

	const conflicts = new Map(
		first.conflicts.map((conflict) => [conflict.blockId, conflict]),
	)
	const drawn = redline(draftNow.value, merged.snapshot)

	return (
		<>
			<RedlineView
				cards={cards}
				flag={(blockId) => {
					const conflict = conflicts.get(blockId)
					if (conflict === undefined) return null
					if (conflict.pick === null)
						return 'Conflict · no side picked, showing this Revision’s'
					return conflict.pick === 'draft'
						? 'Conflict · keeping the Draft’s'
						: 'Conflict · keeping this Revision’s'
				}}
				onAskSource={onAskSource}
				onComment={onComment}
				place={place}
				redline={drawn}
			/>
			<ReferenceChanges changes={drawn.references} />
		</>
	)
}
