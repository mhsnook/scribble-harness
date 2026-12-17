import { useState } from 'react'

import { Frame } from '../../../src/client/components/Frame'
import { BackLink } from '../../../src/client/components/TitleBar'
import { articleLink } from '../../../src/client/revisions/links'
import { RevisionsScreen } from '../../../src/client/revisions/RevisionsScreen'
import { ARTICLE_TITLE } from '../../mock/content'
import { MockRevisions } from '../../mock/MockRevisions'
import type { MemoryRevisionsOptions } from '../../mock/revisions'
import { emptyRevisions, oid, type RevisionsSeed } from '../../mock/revisions-content'

/**
 * 7(a)–(e) — the Revisions screen: the Draft's Versions and the Article's
 * Revisions on the left, and an open Version on the right.
 */

function ListWindow({
	seed,
	options,
	picked: first = [],
}: {
	seed?: () => RevisionsSeed
	options?: MemoryRevisionsOptions
	picked?: string[]
}) {
	const [picked, setPicked] = useState<readonly string[]>(first)

	return (
		<MockRevisions options={options} seed={seed}>
			<Frame className="rounded-none" width="100%">
				<RevisionsScreen
					articleId="cities"
					articleTitle={ARTICLE_TITLE}
					back={<BackLink {...articleLink('cities')}>Article</BackLink>}
					bodyClassName="h-[52rem]"
					onPicked={setPicked}
					picked={picked}
				/>
			</Frame>
		</MockRevisions>
	)
}

/** 7(a) Three Versions of the Draft and five Revisions, two waiting on the Team. */
export function RevisionsScreenPopulated() {
	return <ListWindow />
}

/** 7(b) An Article with a Draft and nothing saved yet. */
export function RevisionsScreenEmpty() {
	return <ListWindow seed={emptyRevisions} />
}

/** 7(c) Before the lists have been read. */
export function RevisionsScreenLoading() {
	return <ListWindow options={{ stall: true }} />
}

/** 7(d) Version 3 of the Draft, opened read-only. */
export function VersionOpenScreen() {
	return <ListWindow picked={[oid(3)]} />
}

/** 7(e) The Redline between Version 1 and Version 3. */
export function VersionsComparedScreen() {
	return <ListWindow picked={[oid(1), oid(3)]} />
}
