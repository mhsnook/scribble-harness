import type { Version } from '../../shared/revision'

/**
 * A Version is shown by its number in its line — the Draft's Versions count
 * 1, 2, 3 on their own, and each Revision's count on their own — and never by
 * its oid (`context.md`, "Version").
 */

/** Each Version's number in its line, by oid. Counted in the order they were
 * saved, so a Version keeps its number as newer ones arrive. */
export function versionNumbers(versions: readonly Version[]): Map<string, number> {
	const byLine = new Map<string | null, Version[]>()
	for (const version of versions) {
		const line = byLine.get(version.revisionId) ?? []
		line.push(version)
		byLine.set(version.revisionId, line)
	}

	const numbers = new Map<string, number>()
	for (const line of byLine.values()) {
		line
			.toSorted((a, b) => a.createdAt - b.createdAt)
			.forEach((version, index) => numbers.set(version.oid, index + 1))
	}

	return numbers
}

/** One line's Versions, newest first: the Draft's when `revisionId` is null. */
export function versionsOf(
	versions: readonly Version[],
	revisionId: string | null,
): Version[] {
	return versions
		.filter((version) => version.revisionId === revisionId)
		.sort((a, b) => b.createdAt - a.createdAt)
}

/** "Version 3", or a plain "a Version" when the number is not known yet. */
export function versionName(numbers: ReadonlyMap<string, number>, oid: string): string {
	const number = numbers.get(oid)

	return number === undefined ? 'a Version' : `Version ${number}`
}
