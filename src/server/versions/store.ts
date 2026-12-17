import git from 'isomorphic-git'
import webHttp from 'isomorphic-git/http/web'
import type { HttpClient } from 'isomorphic-git/http/web'

import { MemoryFS } from './memory-fs'

/**
 * One Article's Versions as git commits in its Artifacts repo —
 * docs/revisions.md. The store deals in files: a flat map of repo path to file
 * text, which `src/shared/version/` turns into and out of a snapshot.
 *
 * The Artifacts binding reads commits, trees and blobs, and cannot write them,
 * so `commit` builds the objects with isomorphic-git in memory and pushes them
 * over the Git protocol.
 */

/** Repo path to file text, such as `{ 'draft/order.json': '…' }`. */
export type Files = Record<string, string>

export type CommitInput = {
	branch: string
	/** Zero for a root commit, one for an ordinary commit, two for a merge. The
	 * first is the head the branch must have, unless the branch is new. */
	parents: readonly string[]
	files: Files
	message: string
	/** A display name. Nothing verifies it — docs/revisions.md, "Who wrote it". */
	author: string
}

export type StoredCommit = {
	oid: string
	parents: string[]
	message: string
	author: string
	/** Unix seconds. */
	time: number
}

export type VersionStore = {
	commit(input: CommitInput): Promise<{ oid: string }>
	readFiles(oid: string): Promise<Files>
	readCommit(oid: string): Promise<StoredCommit | null>
	head(branch: string): Promise<string | null>
}

/**
 * The branch moved since the caller read it, so the commit was not written.
 * Read the head again, rebuild on it, and retry.
 */
export class StaleHeadError extends Error {
	override readonly name = 'StaleHeadError'

	constructor(
		readonly branch: string,
		readonly expected: string | null,
		readonly actual: string | null,
	) {
		super(`Branch ${branch} is at ${actual ?? 'nothing'}, not ${expected ?? 'nothing'}.`)
	}
}

/** Artifacts stayed busy or unreachable through every retry. */
export class StoreBusyError extends Error {
	override readonly name = 'StoreBusyError'
}

export type StoreOptions = {
	/** The client isomorphic-git pushes through. Tests wrap it to count or fail
	 * requests. */
	http?: HttpClient
	/** Waits between retries. Tests replace it so that a retry costs no time. */
	wait?: (ms: number) => Promise<void>
}

const NO_COMMIT = '0000000000000000000000000000000000000000'
// The email is a placeholder on a reserved domain, because a git commit needs
// one and the app holds no address for anyone.
const AUTHOR_EMAIL = 'writer@scribble.invalid'
const RETRIES = 4
const FIRST_DELAY_MS = 200
const LONGEST_DELAY_MS = 5_000
// The shortest TTL Artifacts accepts, which is enough because each push attempt
// mints its own token.
const TOKEN_TTL_SECONDS = 60
const BLOB_READS_AT_ONCE = 6

/** The Artifacts repo name for an Article. */
export function repoNameFor(articleId: string): string {
	const name = `article-${articleId}`
	// Checks the name against Artifacts' naming rule, so that an id it would refuse
	// fails here with the Article named: a letter or digit, then letters, digits,
	// `.`, `_`, `-`. The ceiling is the 63 characters Artifacts sets for a
	// namespace, because its docs give none for a repo.
	if (!/^[A-Za-z0-9][A-Za-z0-9._-]{1,62}$/.test(name)) {
		throw new Error(`No Artifacts repo name can hold the Article id ${articleId}.`)
	}
	return name
}

export function versionStore(
	artifacts: Artifacts,
	articleId: string,
	options: StoreOptions = {},
): VersionStore {
	const name = repoNameFor(articleId)
	const http = options.http ?? webHttp
	const wait =
		options.wait ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))

	/** Retries what Artifacts answers with "busy" or "not ready yet". */
	async function retrying<T>(attempt: () => Promise<T>): Promise<T> {
		for (let tries = 0; ; tries++) {
			try {
				return await attempt()
			} catch (error) {
				const delay = retryDelay(error, tries)
				if (delay === null) throw error
				if (tries >= RETRIES) {
					throw new StoreBusyError(`Artifacts stayed busy for repo ${name}.`, {
						cause: error,
					})
				}
				await wait(delay)
			}
		}
	}

	/** Answers null when the repo does not exist yet. */
	async function openRepo(): Promise<ArtifactsRepo | null> {
		try {
			return await retrying(() => artifacts.get(name))
		} catch (error) {
			if (artifactsCode(error) === 'NOT_FOUND') return null
			throw error
		}
	}

	async function remoteAndToken(): Promise<{ remote: string; token: string }> {
		let repo = await openRepo()
		if (repo === null) {
			try {
				// The initial token is used for this push and never stored.
				const created = await artifacts.create(name, { setDefaultBranch: 'main' })
				return { remote: created.remote, token: created.token }
			} catch (error) {
				// Another writer created the repo first, which serves as well.
				if (artifactsCode(error) !== 'ALREADY_EXISTS') throw error
				repo = await retrying(() => artifacts.get(name))
			}
		}
		using held = repo
		const [info, token] = await Promise.all([
			held.info(),
			held.createToken('write', TOKEN_TTL_SECONDS),
		])
		return { remote: info.remote, token: token.plaintext }
	}

	async function head(branch: string): Promise<string | null> {
		const repo = await openRepo()
		if (repo === null) return null
		using held = repo
		// A ref always names a commit, so `[]` means the branch does not exist.
		const [newest] = await retrying(() =>
			held.log({ ref: `refs/heads/${branch}`, limit: 1 }),
		)
		return newest?.hash ?? null
	}

	async function commit(input: CommitInput): Promise<{ oid: string }> {
		const expected = input.parents[0] ?? null
		const built = await buildCommit(input)

		return retrying(async () => {
			const { remote, token } = await remoteAndToken()
			let advertised: string | null = null
			try {
				await git.push({
					fs: built.fs,
					gitdir: built.gitdir,
					http: busyAware(http),
					url: remote,
					ref: input.branch,
					// Forced, because isomorphic-git's fast-forward check reads the
					// parent and this filesystem does not hold it. The pre-push hook and
					// the remote's compare-and-swap on the advertised head guard the
					// branch instead.
					force: true,
					headers: { Authorization: `Bearer ${token}` },
					onPrePush: ({ remoteRef }) => {
						advertised = remoteRef.oid === NO_COMMIT ? null : remoteRef.oid
						return advertised === null || advertised === expected
					},
				})
			} catch (error) {
				if (gitCode(error) === 'UserCanceledError') {
					// The head is this commit when an earlier try landed and Artifacts
					// still answered busy, so the commit is written.
					if (advertised === built.oid) return { oid: built.oid }
					throw new StaleHeadError(input.branch, expected, advertised)
				}
				if (refRefused(error)) {
					// Reads the head again when the remote refused the ref update, because
					// either the branch moved after discovery or the repo lacks a parent,
					// and only a fresh read tells which.
					const now = await head(input.branch)
					if (now !== advertised) throw new StaleHeadError(input.branch, expected, now)
				}
				throw error
			}
			return { oid: built.oid }
		})
	}

	async function readCommit(oid: string): Promise<StoredCommit | null> {
		const repo = await openRepo()
		if (repo === null) return null
		using held = repo
		const found = await retrying(() => held.readCommit(oid))
		if (found === null) return null
		return {
			oid: found.hash,
			parents: found.parents,
			message: found.message,
			author: found.author.name,
			time: found.authoredAt,
		}
	}

	async function readFiles(oid: string): Promise<Files> {
		const repo = await openRepo()
		if (repo === null) throw new Error(`Article ${articleId} has no Versions repo.`)
		using held = repo
		const found = await retrying(() => held.readCommit(oid))
		if (found === null) throw new Error(`No commit ${oid} in repo ${name}.`)

		const blobs: { path: string; hash: string }[] = []
		async function walk(treeHash: string, prefix: string): Promise<void> {
			const entries = await retrying(() => held.readTree(treeHash))
			if (entries === null) throw new Error(`No tree ${treeHash} in repo ${name}.`)
			const below: Promise<void>[] = []
			for (const entry of entries) {
				const path = `${prefix}${entry.name}`
				if (entry.type === 'tree') below.push(walk(entry.hash, `${path}/`))
				else if (entry.type === 'blob') blobs.push({ path, hash: entry.hash })
				else throw new Error(`${path} in commit ${oid} is a ${entry.type}, not a file.`)
			}
			await Promise.all(below)
		}
		await walk(found.treeHash, '')

		const files: Files = {}
		let next = 0
		async function reader(): Promise<void> {
			while (next < blobs.length) {
				const { path, hash } = blobs[next++]!
				const blob = await retrying(() => held.readBlob(hash))
				if (blob === null) throw new Error(`No blob ${hash} for ${path} in repo ${name}.`)
				files[path] = await blob.text()
			}
		}
		await Promise.all(Array.from({ length: BLOB_READS_AT_ONCE }, reader))
		return sortedByPath(files)
	}

	return { commit, readFiles, readCommit, head }
}

type Dir = { files: Map<string, string>; dirs: Map<string, Dir> }

/**
 * Writes the commit and its whole tree into a fresh in-memory repo that holds
 * no other object. The new commit is marked shallow, so that the push never
 * walks into parents this filesystem does not have.
 */
async function buildCommit(input: CommitInput) {
	const fs = new MemoryFS()
	const gitdir = '/repo.git'
	await git.init({ fs, gitdir, bare: true, defaultBranch: 'main' })

	const root: Dir = { files: new Map(), dirs: new Map() }
	for (const [path, text] of Object.entries(input.files)) {
		const parts = path.split('/')
		if (parts.some((part) => part === '' || part === '.' || part === '..')) {
			throw new Error(`${JSON.stringify(path)} is not a repo path.`)
		}
		let dir = root
		for (const part of parts.slice(0, -1)) {
			if (dir.files.has(part)) throw new Error(`${path} sits under a file.`)
			let next = dir.dirs.get(part)
			if (next === undefined) {
				next = { files: new Map(), dirs: new Map() }
				dir.dirs.set(part, next)
			}
			dir = next
		}
		const leaf = parts.at(-1)!
		if (dir.dirs.has(leaf)) throw new Error(`${path} is a folder as well as a file.`)
		dir.files.set(leaf, text)
	}

	const encoder = new TextEncoder()
	async function writeDir(dir: Dir): Promise<string> {
		const tree = []
		for (const [path, text] of dir.files) {
			const oid = await git.writeBlob({ fs, gitdir, blob: encoder.encode(text) })
			tree.push({ mode: '100644', path, oid, type: 'blob' as const })
		}
		for (const [path, sub] of dir.dirs) {
			tree.push({ mode: '040000', path, oid: await writeDir(sub), type: 'tree' as const })
		}
		return git.writeTree({ fs, gitdir, tree })
	}

	const who = {
		name: input.author,
		email: AUTHOR_EMAIL,
		timestamp: Math.floor(Date.now() / 1000),
		timezoneOffset: 0,
	}
	const oid = await git.writeCommit({
		fs,
		gitdir,
		commit: {
			tree: await writeDir(root),
			parent: [...input.parents],
			author: who,
			committer: who,
			message: input.message.endsWith('\n') ? input.message : `${input.message}\n`,
		},
	})
	await fs.promises.writeFile(`${gitdir}/shallow`, `${oid}\n`)
	await git.writeRef({ fs, gitdir, ref: `refs/heads/${input.branch}`, value: oid })
	return { fs, gitdir, oid }
}

/** A busy answer from the Git endpoint, raised before isomorphic-git reads it. */
class GitBusyError extends Error {
	constructor(readonly retryAfterMs: number | null) {
		super('Artifacts answered the push with 503.')
	}
}

function busyAware(http: HttpClient): HttpClient {
	return {
		async request(request) {
			const response = await http.request(request)
			if (response.statusCode === 503) {
				const seconds = Number(response.headers?.['retry-after'])
				throw new GitBusyError(Number.isFinite(seconds) ? seconds * 1000 : null)
			}
			return response
		},
	}
}

/** How long to wait before retrying, or null when the error is not worth a retry. */
function retryDelay(error: unknown, tries: number): number | null {
	const backoff = Math.min(FIRST_DELAY_MS * 2 ** tries, LONGEST_DELAY_MS)
	if (error instanceof GitBusyError) {
		return Math.min(error.retryAfterMs ?? backoff, LONGEST_DELAY_MS)
	}
	switch (artifactsCode(error)) {
		case 'UPSTREAM_UNAVAILABLE':
		case 'CREATE_IN_PROGRESS':
		case 'IMPORT_IN_PROGRESS':
		case 'FORK_IN_PROGRESS':
			return backoff
		default:
			return null
	}
}

function artifactsCode(error: unknown): string | undefined {
	if (error instanceof Error && error.name === 'ArtifactsError') {
		return (error as ArtifactsError).code
	}
	return undefined
}

function gitCode(error: unknown): string | undefined {
	if (typeof error === 'object' && error !== null && 'code' in error) {
		return String(error.code)
	}
	return undefined
}

function refRefused(error: unknown): boolean {
	return gitCode(error) === 'GitPushError'
}

function sortedByPath(files: Files): Files {
	return Object.fromEntries(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : 1)))
}
