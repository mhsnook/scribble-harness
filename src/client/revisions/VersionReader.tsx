import type { ReactNode } from 'react'

import type { Version } from '../../shared/revision'
import { redline, type Snapshot } from '../../shared/version'
import { EmptySlot } from '../components/Field'
import { Loading } from '../components/Loading'
import { Notice } from '../components/Notice'
import { dateAndTime } from '../lib/when'
import { BlockView } from './BlockView'
import { redlineNaming } from './comments'
import { versionName } from './numbering'
import { RedlineView } from './RedlineView'
import { ReferenceChanges, ReferenceListing } from './ReferenceChanges'
import { type Read, useSnapshot } from './store'

/**
 * A Version opened read-only, or two Versions opened as the Redline between
 * them — `docs/revisions.md`, "The screens". The older of the two is the side
 * the Redline reads from, whichever was picked first.
 */

export interface VersionReaderProps {
	/** One oid to read, two to compare, none for the prompt. */
	picked: readonly string[]
	versions: readonly Version[]
	numbers: ReadonlyMap<string, number>
}

export function VersionReader({ picked, versions, numbers }: VersionReaderProps) {
	const chosen = picked
		.map((oid) => versions.find((version) => version.oid === oid))
		.filter((version): version is Version => version !== undefined)
		.sort((a, b) => a.createdAt - b.createdAt)

	const [first, second] = chosen
	const before = useSnapshot(first?.oid ?? null)
	const after = useSnapshot(second?.oid ?? null)

	if (first === undefined) {
		return (
			<EmptySlot className="m-6">
				Choose a Version to read it, or tick two to see the Redline between them.
			</EmptySlot>
		)
	}

	const name = (version: Version) => versionName(numbers, version.oid)

	if (second === undefined) {
		return (
			<article aria-label={name(first)} className="flex flex-col gap-5 px-8 py-6">
				<VersionHeading name={name(first)} version={first} />
				<Opened read={before}>
					{(snapshot) => (
						<>
							<VersionProse snapshot={snapshot} />
							<ReferenceListing references={Object.values(snapshot.references)} />
						</>
					)}
				</Opened>
			</article>
		)
	}

	return (
		<article
			aria-label={`${name(first)} against ${name(second)}`}
			className="flex flex-col gap-5 px-8 py-6"
		>
			<header className="flex flex-col gap-1">
				<p className="label-meta">Redline</p>
				<h3 className="text-15 font-medium text-ink">
					{`What ${name(second)} changes against ${name(first)}`}
				</h3>
				<p className="text-12 text-faint">{`${first.message} → ${second.message}`}</p>
			</header>
			<Opened read={before}>
				{(from) => (
					<Opened read={after}>
						{(to) => {
							const drawn = redline(from, to)
							const naming = redlineNaming(drawn.entries.map((entry) => entry.blockId))

							return (
								<>
									<RedlineView
										place={(id) => `¶${naming.paragraphOrdinals.get(id) ?? ''}`}
										redline={drawn}
									/>
									<ReferenceChanges changes={drawn.references} />
								</>
							)
						}}
					</Opened>
				)}
			</Opened>
		</article>
	)
}

function VersionHeading({ version, name }: { version: Version; name: string }) {
	return (
		<header className="flex flex-col gap-1">
			<p className="label-meta">{`${name} · read-only`}</p>
			<h3 className="text-15 font-medium text-ink">{version.message}</h3>
			<p className="text-12 text-faint">{`${version.author} · ${dateAndTime(version.createdAt)}`}</p>
		</header>
	)
}

/** A snapshot's Blocks, in the Draft's typography. */
export function VersionProse({ snapshot }: { snapshot: Snapshot }) {
	if (snapshot.order.length === 0) {
		return <EmptySlot>This Version holds no paragraphs.</EmptySlot>
	}

	return (
		<div className="prose-draft text-15">
			{snapshot.order.map((id) => (
				<div key={id} className="redline-block">
					<BlockView json={snapshot.blocks[id]} />
				</div>
			))}
		</div>
	)
}

/** Draws `children` once the read lands, and the reading line or the failure
 * until then. */
export function Opened<T>({
	read,
	children,
}: {
	read: Read<T>
	children: (value: T) => ReactNode
}) {
	if (read.state === 'reading') return <Loading>Opening the Version…</Loading>
	if (read.state === 'failed') return <Notice>{read.failure}</Notice>

	return <>{children(read.value)}</>
}
