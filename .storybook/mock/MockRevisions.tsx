import { type ReactNode, useState, useSyncExternalStore } from 'react'

import { RevisionsProvider } from '../../src/client/revisions/store'
import {
	type MemoryRevisions,
	type MemoryRevisionsOptions,
	memoryRevisions,
	storeOf,
} from './revisions'
import { type RevisionsSeed, seededRevisions } from './revisions-content'

/**
 * The Revisions seam held in memory, for a story. One memory per mount, so a
 * story starts from its seed every time it is opened.
 */
export function MockRevisions({
	seed = seededRevisions,
	options = {},
	memory: given,
	children,
}: {
	seed?: () => RevisionsSeed
	options?: MemoryRevisionsOptions
	/** A memory the story built, so its play can write as another person would. */
	memory?: MemoryRevisions
	children: ReactNode
}) {
	const [memory] = useState<MemoryRevisions>(
		() => given ?? memoryRevisions(seed(), options),
	)
	const state = useSyncExternalStore(memory.subscribe, memory.getState)

	return (
		<RevisionsProvider value={storeOf(memory, state, options)}>
			{children}
		</RevisionsProvider>
	)
}
