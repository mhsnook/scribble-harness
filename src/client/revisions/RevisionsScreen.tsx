import { type ReactNode, useState } from 'react'

import type { Revision } from '../../shared/revision'
import { sameJson } from '../../shared/version'
import { FrameBody } from '../components/Frame'
import { Panel, PanelHeader } from '../components/Panel'
import { Skeleton } from '../components/Skeleton'
import { TitleBar } from '../components/TitleBar'
import { Composer } from './Composer'
import { AuthorLine } from './NamePrompt'
import { versionNumbers, versionsOf } from './numbering'
import { RevisionList } from './RevisionList'
import { StartRevision } from './StartRevision'
import { readSnapshot, useFocusCount, useRead, useRevisions } from './store'
import { nextPicked, VersionList } from './VersionList'
import { VersionReader } from './VersionReader'

/**
 * The Revisions screen — `docs/revisions.md`, "The screens". The Draft's
 * Versions and the Article's Revisions on the left, and whatever Version is open
 * on the right.
 */

export interface RevisionsScreenProps {
	articleId: string
	/** Null while the Article is still being read. */
	articleTitle: string | null
	/** The way back to the Article — a `BackLink` in the app. */
	back?: ReactNode
	/** A Revision just started, to open it. */
	onStarted?: (revision: Revision) => void
	/** The Versions open on the right: one to read, two to compare. Held here
	 * when the caller does not hold them. */
	picked?: readonly string[]
	onPicked?: (picked: string[]) => void
	/** The Panel row's height, in a story. The app's screen fills the window. */
	bodyClassName?: string
}

export function RevisionsScreen({
	articleId,
	articleTitle,
	back,
	onStarted,
	picked: heldPicked,
	onPicked,
	bodyClassName,
}: RevisionsScreenProps) {
	const store = useRevisions()
	const numbers = versionNumbers(store.versions ?? [])
	const draftVersions = store.versions === null ? null : versionsOf(store.versions, null)
	const [ownPicked, setOwnPicked] = useState<readonly string[]>([])
	const picked = heldPicked ?? ownPicked
	const pick = (next: string[]) => {
		setOwnPicked(next)
		onPicked?.(next)
	}

	return (
		<>
			<TitleBar
				actions={<AuthorLine />}
				back={back}
				subtitle={
					articleTitle ?? <Skeleton className="w-40" label="Opening the Article" />
				}
				title="Versions and Revisions"
			/>
			<FrameBody className={bodyClassName} row>
				<Panel variant="sunk" width="27rem">
					<section aria-label="The Draft's Versions" className="flex flex-col gap-2.5">
						<PanelHeader
							meta={draftVersions === null ? null : countVersions(draftVersions.length)}
							title="The Draft"
						/>
						<DraftState newest={draftVersions?.[0]?.oid ?? null} numbers={numbers} />
						<Composer
							failure="The Version was not saved."
							label="What changed in this Version"
							onSend={(message, author) => store.actions.saveVersion({ message, author })}
							placeholder="What changed, in one line"
							send="save a Version"
						/>
						<VersionList
							empty="No Versions yet. Save one to keep the Draft as it stands now."
							numbers={numbers}
							onOpen={(oid) => pick([oid])}
							onTick={(oid) => pick(nextPicked(picked, oid))}
							picked={picked}
							versions={draftVersions}
						/>
					</section>

					<section
						aria-label="Revisions"
						className="flex flex-col gap-2.5 border-t border-rule pt-3.5"
					>
						<PanelHeader title="Revisions" />
						<StartRevision
							onStart={(request) => store.actions.startRevision(request)}
							onStarted={onStarted}
						/>
						<RevisionList
							articleId={articleId}
							numbers={numbers}
							revisions={store.revisions}
						/>
					</section>
				</Panel>

				<Panel divider="left" padded={false}>
					<VersionReader
						numbers={numbers}
						picked={picked}
						versions={store.versions ?? []}
					/>
				</Panel>
			</FrameBody>
		</>
	)
}

function countVersions(count: number): string {
	return `${count} ${count === 1 ? 'Version' : 'Versions'}`
}

/** Whether the Draft has changed since its newest Version, so the writer knows
 * whether saving one would keep anything new. */
function DraftState({
	newest,
	numbers,
}: {
	newest: string | null
	numbers: ReadonlyMap<string, number>
}) {
	const { actions } = useRevisions()
	// Read again on coming back to the window, because typing in the Draft syncs
	// no row this screen hears.
	const focused = useFocusCount()
	const changed = useRead(
		newest === null ? null : `${newest}:${focused}`,
		async () => {
			const [draft, saved] = await Promise.all([
				actions.readDraft(),
				readSnapshot(actions, newest ?? ''),
			])

			return !sameJson(draft, saved)
		},
		'The Draft did not open.',
		// Against another Version it is another answer, so it is not shown early.
		newest,
	)

	if (newest === null) return null
	if (changed.state === 'reading')
		return <Skeleton className="w-52" label="Reading the Draft" />
	if (changed.state === 'failed')
		return <p className="text-12 text-muted">{changed.failure}</p>

	const name = `Version ${numbers.get(newest) ?? ''}`.trim()

	return (
		<p className="text-12 text-muted">
			{changed.value
				? `The Draft has changed since ${name}.`
				: `The Draft is the same as ${name}.`}
		</p>
	)
}
