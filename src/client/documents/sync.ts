import type { Collection } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { useEffect } from 'react'

import type { DocumentPage } from '../../shared/document'
import {
	documentCollections,
	type PageRow,
	type ScanJobRow,
	type ScanRow,
	toPages,
} from '../../shared/document-sync'
import { roomClients } from '../lib/rooms'

/** One party-db connection per document, to its Document Room —
 * `docs/documents.md`. */

type DocumentSync = {
	page: Collection<PageRow>
	scan: Collection<ScanRow>
	scan_job: Collection<ScanJobRow>
}

const rooms = roomClients<DocumentSync>('document-room', documentCollections, (db) => ({
	page: db.page as Collection<PageRow>,
	scan: db.scan as Collection<ScanRow>,
	scan_job: db.scan_job as Collection<ScanJobRow>,
}))

/** What the room's scan jobs say about each page, by page key. */
export type ScanState = {
	/** Pages waiting, oldest request first. */
	queued: ReadonlySet<number>
	running: ReadonlySet<number>
	/** Why a page's last scan failed. */
	failures: ReadonlyMap<number, string>
}

export type DocumentRoomState = ScanState & {
	pages: DocumentPage[]
	ready: boolean
}

/** A document's pages and scan jobs, live from its room, which this screen
 * holds open while it is mounted. */
export function useDocumentRoom(id: string): DocumentRoomState {
	const sync = rooms.get(id)
	useEffect(() => rooms.retain(id), [id])

	const pages = useLiveQuery((q) => q.from({ page: sync.page }), [sync.page])
	const scans = useLiveQuery((q) => q.from({ scan: sync.scan }), [sync.scan])
	const jobs = useLiveQuery(
		(q) => q.from({ job: sync.scan_job }).orderBy(({ job }) => job.seq),
		[sync.scan_job],
	)

	const queued = new Set<number>()
	const running = new Set<number>()
	const failures = new Map<number, string>()
	for (const job of jobs.data) {
		if (job.state === 'queued') queued.add(job.page)
		if (job.state === 'running') running.add(job.page)
		if (job.state === 'failed')
			failures.set(job.page, job.failure ?? 'That page did not scan.')
	}

	return {
		pages: toPages(pages.data, scans.data),
		ready: pages.isReady && scans.isReady && jobs.isReady,
		queued,
		running,
		failures,
	}
}
