import { useState } from 'react'

import { Frame } from '../../../src/client/components/Frame'
import { BackLink } from '../../../src/client/components/TitleBar'
import { revisionsLink } from '../../../src/client/revisions/links'
import { RevisionScreen } from '../../../src/client/revisions/RevisionScreen'
import type { RevisionView } from '../../../src/client/revisions/views'
import { ARTICLE_TITLE } from '../../mock/content'
import { MockRevisions } from '../../mock/MockRevisions'
import type { MemoryRevisions, MemoryRevisionsOptions } from '../../mock/revisions'

/**
 * 7(f)–(l) — one Revision, in each state worth seeing. The views open on what
 * the state asks for: writing while it is being written, the Redline after.
 */

function RevisionWindow({
	revisionId,
	views,
	onViews,
	options,
	memory,
}: {
	revisionId: string
	views?: RevisionView[]
	onViews?: (views: RevisionView[]) => void
	options?: MemoryRevisionsOptions
	memory?: MemoryRevisions
}) {
	return (
		<MockRevisions memory={memory} options={options}>
			<Frame className="rounded-none" width="100%">
				<RevisionScreen
					articleTitle={ARTICLE_TITLE}
					back={<BackLink {...revisionsLink('cities')}>Versions and Revisions</BackLink>}
					bodyClassName="h-[47rem]"
					onViews={onViews}
					revisionId={revisionId}
					views={views}
				/>
			</Frame>
		</MockRevisions>
	)
}

/** 7(f) Being written: the Revision's copy of the Draft beside the conversation. */
export function RevisionDraftingScreen() {
	return <RevisionWindow revisionId="rev-starts" />
}

/** 7(g) Submitted, with Comments in the margin and an open Source request. */
export function RevisionSubmittedScreen() {
	return <RevisionWindow revisionId="rev-figures" />
}

/** 7(h) Submitted against an older Version, so Accepting meets two Conflicts. */
export function RevisionConflictsScreen() {
	return <RevisionWindow revisionId="rev-hearing" />
}

/** 7(i) Accepted, which is final. */
export function RevisionAcceptedScreen() {
	return <RevisionWindow revisionId="rev-officer" />
}

/** 7(j) Declined, and readable. */
export function RevisionDeclinedScreen() {
	return <RevisionWindow revisionId="rev-cut" />
}

/** 7(k) One added paragraph in twelve, so the rest fold away. */
export function RedlineFoldsScreen() {
	return <RevisionWindow revisionId="rev-starts" views={['redline', 'conversation']} />
}

/** 7(l) A failed write, shown where the person was acting. */
export function RevisionRefusedScreen() {
	return (
		<RevisionWindow
			options={{
				refuse: { addComment: 'The Article is offline. Try again in a moment.' },
			}}
			revisionId="rev-figures"
		/>
	)
}

/** 7(n)–(p) A Revision someone else is acting on at the same time: the story
 * holds the memory, so its play can write as the other person would. */
export function RevisionSharedScreen({
	memory,
	revisionId,
	views,
}: {
	memory: MemoryRevisions
	revisionId: string
	views?: RevisionView[]
}) {
	return <RevisionWindow memory={memory} revisionId={revisionId} views={views} />
}

/** 7(s) A Revision the person leaves while their submit is on its way: the
 * story hears where the screen would have sent them. */
export function RevisionLeftScreen({
	onViews,
}: {
	onViews: (views: RevisionView[]) => void
}) {
	const [here, setHere] = useState(true)

	return (
		<>
			<button onClick={() => setHere(false)} type="button">
				leave
			</button>
			{here ? (
				<RevisionWindow
					onViews={onViews}
					options={{ delay: 800 }}
					revisionId="rev-starts"
				/>
			) : (
				<p>Somewhere else.</p>
			)}
		</>
	)
}
