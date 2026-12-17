import { useSyncExternalStore } from 'react'

/**
 * The name a person types once and the browser keeps — `docs/revisions.md`, "Who
 * wrote it". Every Version, Revision and Comment carries it. Nothing verifies it.
 *
 * One value for the whole page, so a name typed in one composer reaches every
 * other one at once.
 */

const KEY = 'scribble.author-name'

const listeners = new Set<() => void>()

function read(): string | null {
	try {
		const held = window.localStorage.getItem(KEY)

		return held === null || held.trim() === '' ? null : held
	} catch {
		return null
	}
}

/** Kept for this page when the browser will not store it, so the person is not
 * asked again on every write. */
let unstored: string | null = null

function snapshot(): string | null {
	return read() ?? unstored
}

function subscribe(listener: () => void): () => void {
	listeners.add(listener)

	// Another tab typing a name reaches this one through the storage event.
	window.addEventListener('storage', listener)

	return () => {
		listeners.delete(listener)
		window.removeEventListener('storage', listener)
	}
}

export function setAuthorName(name: string): void {
	const trimmed = name.trim()
	unstored = trimmed

	try {
		window.localStorage.setItem(KEY, trimmed)
	} catch {
		// Held for this page in `unstored`.
	}

	for (const listener of listeners) listener()
}

export function forgetAuthorName(): void {
	unstored = null

	try {
		window.localStorage.removeItem(KEY)
	} catch {
		// Ignored, because a browser that refuses storage has stored nothing to
		// remove.
	}

	for (const listener of listeners) listener()
}

export type AuthorName = {
	/** Null until the person has typed one. */
	name: string | null
	setName: (name: string) => void
}

export function useAuthorName(): AuthorName {
	const name = useSyncExternalStore(subscribe, snapshot, () => null)

	return { name, setName: setAuthorName }
}
