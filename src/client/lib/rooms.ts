import type { PartyCollection } from 'party-db'
import { createPartyDb, partyTransport } from 'party-db/client'

/**
 * One party-db client per room, held open while a screen reads it and closed
 * once the last reader leaves — `docs/sync.md`. The Article Agent and the
 * Document Room each build one of these.
 */

type Held<Sync> = {
	sync: Sync
	close: () => void
	readers: number
	idle: ReturnType<typeof setTimeout> | undefined
}

const IDLE_CLOSE_MS = 10_000

export type RoomClients<Sync> = {
	/** A lookup, not a connect, so it is safe in render. */
	get: (room: string) => Sync
	/** Holds the room's client open until the returned release is called. */
	retain: (room: string) => () => void
}

export function roomClients<Sync>(
	/** The room's Durable Object binding in kebab-case, as partyserver routes it. */
	party: string,
	collections: PartyCollection<any>[],
	pick: (db: ReturnType<typeof createPartyDb>['db']) => Sync,
): RoomClients<Sync> {
	const held = new Map<string, Held<Sync>>()

	function closeWhenIdle(room: string, entry: Held<Sync>): void {
		clearTimeout(entry.idle)
		entry.idle = setTimeout(() => {
			if (entry.readers > 0) return
			held.delete(room)
			// Closing is one way: the next reader builds a fresh client.
			entry.close()
		}, IDLE_CLOSE_MS)
	}

	function entryFor(room: string): Held<Sync> {
		const existing = held.get(room)
		if (existing !== undefined) return existing

		const transport = partyTransport({ host: window.location.host, party, room })
		const { db, close } = createPartyDb(transport, collections)
		const entry: Held<Sync> = { sync: pick(db), close, readers: 0, idle: undefined }
		held.set(room, entry)
		// Starts the idle timer now, since nothing has retained it yet, so a render
		// that never mounts still closes this connection.
		closeWhenIdle(room, entry)

		return entry
	}

	return {
		get: (room) => entryFor(room).sync,
		retain: (room) => {
			const entry = entryFor(room)
			entry.readers += 1
			clearTimeout(entry.idle)
			entry.idle = undefined

			return () => {
				entry.readers -= 1
				if (entry.readers === 0) closeWhenIdle(room, entry)
			}
		},
	}
}
