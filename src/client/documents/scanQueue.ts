import { useSyncExternalStore } from 'react'

import type { DocumentPage, ScanEngine } from '../../shared/document'
import { failureText } from '../lib/failure'
import { scanPage } from './api'

/**
 * The scans waiting and running, per document, for the whole tab —
 * `docs/documents.md`. It lives outside React, so leaving a document's screen
 * and coming back finds its batch still going. A reload or a closed tab ends
 * it after the scans in flight, and every finished page is already stored.
 */

/** What a screen reads about one document's scans. */
export type ScanState = {
	/** Pages waiting, in the order they will run. */
	queued: readonly number[]
	running: ReadonlySet<number>
	/** Why a page's last scan failed, by page key. */
	failures: ReadonlyMap<number, string>
}

/** What a batch does with its results. */
export type ScanHooks = {
	/** Each page as it comes back with its new scan. */
	onPage: (page: DocumentPage) => void
	/** Once the document's batch has no scans left. */
	onDone: () => void
}

type Job = { page: number; engine: ScanEngine }

type Queue = {
	waiting: Job[]
	lanes: number
	/** Replaced whole on every change, so `useSyncExternalStore` sees a new
	 * snapshot exactly when something changed. */
	state: ScanState
}

/** Scans in flight at once for one document. Each is one model call of a few
 * seconds. */
const scanLanes = 2

const idle: ScanState = { queued: [], running: new Set(), failures: new Map() }

const queues = new Map<string, Queue>()
const listeners = new Set<() => void>()

function queueFor(id: string): Queue {
	let queue = queues.get(id)
	if (queue === undefined) {
		queue = { waiting: [], lanes: 0, state: idle }
		queues.set(id, queue)
	}
	return queue
}

function publish(queue: Queue, change: Partial<ScanState> = {}): void {
	queue.state = {
		...queue.state,
		queued: queue.waiting.map((job) => job.page),
		...change,
	}
	for (const listener of listeners) listener()
}

async function lane(id: string, queue: Queue, hooks: ScanHooks): Promise<void> {
	queue.lanes += 1
	try {
		for (let job = queue.waiting.shift(); job; job = queue.waiting.shift()) {
			const { page, engine } = job
			publish(queue, { running: new Set(queue.state.running).add(page) })
			try {
				hooks.onPage(await scanPage(id, page, engine))
				const failures = new Map(queue.state.failures)
				failures.delete(page)
				publish(queue, { failures })
			} catch (thrown) {
				const reason = failureText("That page didn't scan.", thrown) ?? ''
				publish(queue, { failures: new Map(queue.state.failures).set(page, reason) })
			} finally {
				const running = new Set(queue.state.running)
				running.delete(page)
				publish(queue, { running })
			}
		}
	} finally {
		queue.lanes -= 1
		if (queue.lanes === 0) hooks.onDone()
	}
}

/** Queues pages for scanning, skipping any already waiting or running. */
export function addScans(
	id: string,
	pages: readonly number[],
	engine: ScanEngine,
	hooks: ScanHooks,
): void {
	const queue = queueFor(id)
	const held = new Set([...queue.waiting.map((job) => job.page), ...queue.state.running])
	for (const page of pages) {
		if (!held.has(page)) queue.waiting.push({ page, engine })
	}
	publish(queue)
	while (queue.lanes < scanLanes && queue.waiting.length > 0) {
		void lane(id, queue, hooks)
	}
}

export function stopScans(id: string): void {
	const queue = queueFor(id)
	queue.waiting = []
	publish(queue)
}

function subscribe(listener: () => void): () => void {
	listeners.add(listener)
	return () => listeners.delete(listener)
}

export function useScanState(id: string): ScanState {
	return useSyncExternalStore(subscribe, () => queues.get(id)?.state ?? idle)
}

/** How many pages each document has waiting or running, for the library list. */
export function useScanCounts(): ReadonlyMap<string, number> {
	return useSyncExternalStore(subscribe, countsSnapshot)
}

let lastCounts: { key: string; counts: Map<string, number> } = {
	key: '',
	counts: new Map(),
}

/** Answers the same Map while nothing changed, because `useSyncExternalStore`
 * re-renders forever on a snapshot that is new on every call. */
function countsSnapshot(): ReadonlyMap<string, number> {
	const counts = new Map<string, number>()
	for (const [id, queue] of queues) {
		const busy = queue.state.queued.length + queue.state.running.size
		if (busy > 0) counts.set(id, busy)
	}
	const key = [...counts].map(([id, busy]) => `${id}:${busy}`).join(',')
	if (key !== lastCounts.key) lastCounts = { key, counts }

	return lastCounts.counts
}
