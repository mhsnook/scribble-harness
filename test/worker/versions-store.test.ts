import { env } from 'cloudflare:test'
import git from 'isomorphic-git'
import webHttp from 'isomorphic-git/http/web'
import type { HttpClient } from 'isomorphic-git/http/web'
import { describe, expect, it } from 'vitest'

import { MemoryFS } from '../../src/server/versions/memory-fs'
import {
	StaleHeadError,
	StoreBusyError,
	repoNameFor,
	versionStore,
	type Files,
} from '../../src/server/versions/store'

// Paths in the shape docs/revisions.md gives a Version, so that the tests
// exercise the nesting the codec will produce.
const files: Files = {
	'draft/order.json': 'b1\nb2\n',
	'draft/blocks/b1.json': '{\n  "text": "Grüße aus Köln — 東京, naïve café"\n}\n',
	'draft/blocks/b2.json': '{\n  "text": "Second paragraph."\n}\n',
	'references/r1.json': '{\n  "title": "Ελληνικά"\n}\n',
	// Git sorts a folder as if its name ended in "/", which puts `a.b` before `a/`
	// and `a0` after it.
	'a.b': 'dot\n',
	'a/c': 'slash\n',
	a0: 'zero\n',
}

function newArticle(): string {
	return crypto.randomUUID()
}

describe('versionStore', () => {
	it('answers null for an Article that has no repo yet', async () => {
		const store = versionStore(env.ARTIFACTS, newArticle())

		expect(await store.head('main')).toBeNull()
		expect(await store.readCommit('1234567890123456789012345678901234567890')).toBeNull()
	})

	it('writes a first commit, creating the repo and the branch', async () => {
		const store = versionStore(env.ARTIFACTS, newArticle())
		const before = Math.floor(Date.now() / 1000)

		const { oid } = await store.commit({
			branch: 'main',
			parents: [],
			files,
			message: 'First Version',
			author: 'Zoë',
		})

		expect(await store.head('main')).toBe(oid)
		const commit = await store.readCommit(oid)
		expect(commit).toMatchObject({
			oid,
			parents: [],
			message: 'First Version',
			author: 'Zoë',
		})
		expect(commit!.time).toBeGreaterThanOrEqual(before)
		expect(await store.readFiles(oid)).toEqual(files)
	})

	it('reads back paths and text exactly, in path order', async () => {
		const store = versionStore(env.ARTIFACTS, newArticle())
		const { oid } = await store.commit({
			branch: 'main',
			parents: [],
			files,
			message: 'm',
			author: 'a',
		})

		const read = await store.readFiles(oid)

		expect(Object.keys(read)).toEqual(Object.keys(files).sort())
		expect(read['draft/blocks/b1.json']).toBe(files['draft/blocks/b1.json'])
	})

	it('writes a commit whose tree is exactly the files given, not the parent plus them', async () => {
		const articleId = newArticle()
		const first = await versionStore(env.ARTIFACTS, articleId).commit({
			branch: 'main',
			parents: [],
			files,
			message: 'm',
			author: 'a',
		})

		// A fresh store, so nothing from the first commit is held in memory.
		const store = versionStore(env.ARTIFACTS, articleId)
		const next: Files = {
			'draft/order.json': 'b2\n',
			'draft/blocks/b2.json': 'changed\n',
		}
		const second = await store.commit({
			branch: 'main',
			parents: [first.oid],
			files: next,
			message: 'Second Version',
			author: 'a',
		})

		expect(await store.head('main')).toBe(second.oid)
		expect((await store.readCommit(second.oid))?.parents).toEqual([first.oid])
		expect(await store.readFiles(second.oid)).toEqual(next)
		expect(await store.readFiles(first.oid)).toEqual(files)
	})

	it('creates a branch from a commit on main and leaves main where it was', async () => {
		const store = versionStore(env.ARTIFACTS, newArticle())
		const base = await store.commit({
			branch: 'main',
			parents: [],
			files,
			message: 'm',
			author: 'a',
		})

		const side = await store.commit({
			branch: 'revision-1',
			parents: [base.oid],
			files: { ...files, 'a.b': 'revised\n' },
			message: 'Revision Version',
			author: 'b',
		})

		expect(await store.head('revision-1')).toBe(side.oid)
		expect(await store.head('main')).toBe(base.oid)
	})

	it('writes a merge commit with both heads as parents', async () => {
		const store = versionStore(env.ARTIFACTS, newArticle())
		const base = await store.commit({
			branch: 'main',
			parents: [],
			files,
			message: 'm',
			author: 'a',
		})
		const main = await store.commit({
			branch: 'main',
			parents: [base.oid],
			files: { ...files, a0: 'main\n' },
			message: 'm',
			author: 'a',
		})
		const side = await store.commit({
			branch: 'revision-1',
			parents: [base.oid],
			files: { ...files, 'a.b': 'side\n' },
			message: 'm',
			author: 'b',
		})

		const merged = { ...files, a0: 'main\n', 'a.b': 'side\n' }
		const merge = await store.commit({
			branch: 'main',
			parents: [main.oid, side.oid],
			files: merged,
			message: 'Accept Revision 1',
			author: 'a',
		})

		expect(await store.head('main')).toBe(merge.oid)
		expect((await store.readCommit(merge.oid))?.parents).toEqual([main.oid, side.oid])
		expect(await store.readFiles(merge.oid)).toEqual(merged)
	})

	describe('refuses a commit whose first parent is not the head', () => {
		it('when the branch moved past it', async () => {
			const store = versionStore(env.ARTIFACTS, newArticle())
			const base = await store.commit({
				branch: 'main',
				parents: [],
				files,
				message: 'm',
				author: 'a',
			})
			const moved = await store.commit({
				branch: 'main',
				parents: [base.oid],
				files: { a0: 'moved\n' },
				message: 'm',
				author: 'a',
			})

			const refusal = await store
				.commit({
					branch: 'main',
					parents: [base.oid],
					files: { a0: 'stale\n' },
					message: 'm',
					author: 'b',
				})
				.catch((error: unknown) => error)

			expect(refusal).toBeInstanceOf(StaleHeadError)
			expect(refusal).toMatchObject({
				branch: 'main',
				expected: base.oid,
				actual: moved.oid,
			})
			expect(await store.head('main')).toBe(moved.oid)
		})

		it('when a root commit is written to a branch that exists', async () => {
			const store = versionStore(env.ARTIFACTS, newArticle())
			const base = await store.commit({
				branch: 'main',
				parents: [],
				files,
				message: 'm',
				author: 'a',
			})

			const refusal = await store
				.commit({ branch: 'main', parents: [], files, message: 'again', author: 'a' })
				.catch((error: unknown) => error)

			expect(refusal).toMatchObject({
				name: 'StaleHeadError',
				expected: null,
				actual: base.oid,
			})
		})

		it('when two writers race on the same parent, and lets exactly one through', async () => {
			const articleId = newArticle()
			const store = versionStore(env.ARTIFACTS, articleId)
			const base = await store.commit({
				branch: 'main',
				parents: [],
				files,
				message: 'm',
				author: 'a',
			})

			const results = await Promise.allSettled(
				['one', 'two', 'three'].map((who) =>
					versionStore(env.ARTIFACTS, articleId).commit({
						branch: 'main',
						parents: [base.oid],
						files: { who: `${who}\n` },
						message: who,
						author: who,
					}),
				),
			)

			const won = results.filter((r) => r.status === 'fulfilled')
			const lost = results.filter((r) => r.status === 'rejected')
			expect(won).toHaveLength(1)
			for (const loss of lost) expect(loss.reason).toBeInstanceOf(StaleHeadError)
			expect(await store.head('main')).toBe(won[0]!.value.oid)
		})
	})

	it('lets one of two first commits through when both create the repo at once', async () => {
		const articleId = newArticle()

		const results = await Promise.allSettled(
			['one', 'two'].map((who) =>
				versionStore(env.ARTIFACTS, articleId).commit({
					branch: 'main',
					parents: [],
					files: { who: `${who}\n` },
					message: who,
					author: who,
				}),
			),
		)

		const won = results.filter((r) => r.status === 'fulfilled')
		const lost = results.filter((r) => r.status === 'rejected')
		expect(won).toHaveLength(1)
		expect(lost.map((r) => r.reason)).toEqual([expect.any(StaleHeadError)])
		expect(await versionStore(env.ARTIFACTS, articleId).head('main')).toBe(
			won[0]!.value.oid,
		)
	})

	it('refuses a parent the repo does not hold, without calling it stale', async () => {
		const store = versionStore(env.ARTIFACTS, newArticle())
		await store.commit({ branch: 'main', parents: [], files, message: 'm', author: 'a' })

		const refusal = await store
			.commit({
				branch: 'revision-1',
				parents: ['1234567890123456789012345678901234567890'],
				files,
				message: 'm',
				author: 'a',
			})
			.catch((error: unknown) => error)

		expect(refusal).not.toBeInstanceOf(StaleHeadError)
		expect(refusal).toMatchObject({ code: 'GitPushError' })
	})

	it('refuses a path that is not a plain relative path', async () => {
		const store = versionStore(env.ARTIFACTS, newArticle())
		for (const path of ['/lead', 'a//b', 'a/../b', 'trailing/']) {
			await expect(
				store.commit({
					branch: 'main',
					parents: [],
					files: { [path]: 'x' },
					message: 'm',
					author: 'a',
				}),
			).rejects.toThrow('is not a repo path')
		}
		await expect(
			store.commit({
				branch: 'main',
				parents: [],
				files: { a: 'file', 'a/b': 'under it' },
				message: 'm',
				author: 'a',
			}),
		).rejects.toThrow('a/b sits under a file.')
	})

	describe('retries when Artifacts answers the push with 503', () => {
		function busyFor(times: number): { http: HttpClient } {
			let left = times
			return {
				http: {
					request: async (request) => {
						if (request.method === 'POST' && left > 0) {
							left--
							return {
								url: request.url,
								method: request.method,
								statusCode: 503,
								statusMessage: 'Service Unavailable',
								headers: { 'retry-after': '1' },
								body: (async function* () {})(),
							}
						}
						return webHttp.request(request)
					},
				},
			}
		}

		it('and writes the commit once the repo is free', async () => {
			const busy = busyFor(2)
			const waits: number[] = []
			const store = versionStore(env.ARTIFACTS, newArticle(), {
				http: busy.http,
				wait: async (ms) => {
					waits.push(ms)
				},
			})

			const { oid } = await store.commit({
				branch: 'main',
				parents: [],
				files,
				message: 'm',
				author: 'a',
			})

			expect(waits).toEqual([1000, 1000])
			expect(await store.head('main')).toBe(oid)
		})

		it('and gives up with StoreBusyError after a bounded number of tries', async () => {
			const busy = busyFor(Number.POSITIVE_INFINITY)
			const waits: number[] = []
			const store = versionStore(env.ARTIFACTS, newArticle(), {
				http: busy.http,
				wait: async (ms) => {
					waits.push(ms)
				},
			})

			await expect(
				store.commit({ branch: 'main', parents: [], files, message: 'm', author: 'a' }),
			).rejects.toBeInstanceOf(StoreBusyError)
			expect(waits).toHaveLength(4)
		})

		it('and answers with the commit when the busy push had in fact landed', async () => {
			// The push reaches Artifacts and moves the branch, and the answer comes back
			// busy, so the retry finds its own commit at the head.
			let landedBusy = false
			const http: HttpClient = {
				request: async (request) => {
					const response = await webHttp.request(request)
					if (request.method !== 'POST' || landedBusy) return response
					landedBusy = true
					for await (const _chunk of response.body ?? []) {
						// Read to the end, so the push is whole before it answers busy.
					}
					return {
						...response,
						statusCode: 503,
						statusMessage: 'Service Unavailable',
						headers: {},
						body: (async function* () {})(),
					}
				},
			}
			const articleId = newArticle()
			const store = versionStore(env.ARTIFACTS, articleId, { http, wait: async () => {} })

			const { oid } = await store.commit({
				branch: 'main',
				parents: [],
				files,
				message: 'm',
				author: 'a',
			})

			expect(landedBusy).toBe(true)
			expect(await versionStore(env.ARTIFACTS, articleId).head('main')).toBe(oid)
		})
	})

	it('names the repo for the Article and refuses an id no repo name can hold', () => {
		expect(repoNameFor('0f8c1d2e-aaaa-bbbb-cccc-1234567890ab')).toBe(
			'article-0f8c1d2e-aaaa-bbbb-cccc-1234567890ab',
		)
		expect(() => repoNameFor('has space')).toThrow('No Artifacts repo name')
		expect(() => repoNameFor('x'.repeat(60))).toThrow('No Artifacts repo name')
	})
})

// `Symbol.dispose` is missing from the ES2023 lib this project compiles against.
const DISPOSE = (Symbol as unknown as { dispose: symbol }).dispose

/** Wraps the binding so that a test can count the calls the store makes. */
function counted(artifacts: Artifacts): { binding: Artifacts; calls: string[] } {
	const calls: string[] = []
	const repoMethods = [
		'info',
		'createToken',
		'log',
		'readCommit',
		'readTree',
		'readBlob',
	] as const
	const binding = {
		create: (...args: Parameters<Artifacts['create']>) => {
			calls.push('create')
			return artifacts.create(...args)
		},
		get: async (name: string) => {
			calls.push('get')
			const repo = await artifacts.get(name)
			// The store holds the repo with `using`, which calls this.
			const wrapped: Record<string | symbol, unknown> = {
				[DISPOSE]: () => (repo as unknown as Record<symbol, () => void>)[DISPOSE]!(),
			}
			for (const method of repoMethods) {
				wrapped[method] = (...args: unknown[]) => {
					calls.push(method)
					return (repo[method] as (...a: unknown[]) => unknown)(...args)
				}
			}
			return wrapped
		},
	}
	return { binding: binding as unknown as Artifacts, calls }
}

function countedHttp(): { http: HttpClient; requests: string[] } {
	const requests: string[] = []
	return {
		requests,
		http: {
			request: (request) => {
				requests.push(request.method ?? 'GET')
				return webHttp.request(request)
			},
		},
	}
}

function tally(calls: string[]): Record<string, number> {
	const counts: Record<string, number> = {}
	for (const call of calls) counts[call] = (counts[call] ?? 0) + 1
	return counts
}

describe('the cost of a long Article', () => {
	// About 150 small files: the order, 140 Blocks and 9 References.
	const long: Files = { 'draft/order.json': '' }
	for (let i = 0; i < 140; i++) {
		long[`draft/blocks/b${i}.json`] = JSON.stringify(
			{ text: `Paragraph ${i}. `.repeat(20) },
			null,
			2,
		)
		long['draft/order.json'] += `b${i}\n`
	}
	for (let i = 0; i < 9; i++)
		long[`references/r${i}.json`] = JSON.stringify({ url: `https://example.com/${i}` })

	it('is one push and a handful of binding calls per commit, and one binding call per file to read', async () => {
		const articleId = newArticle()
		const first = counted(env.ARTIFACTS)
		const firstHttp = countedHttp()
		let started = performance.now()
		const base = await versionStore(first.binding, articleId, {
			http: firstHttp.http,
		}).commit({
			branch: 'main',
			parents: [],
			files: long,
			message: 'm',
			author: 'a',
		})
		const firstMs = performance.now() - started

		const next = counted(env.ARTIFACTS)
		const nextHttp = countedHttp()
		started = performance.now()
		const second = await versionStore(next.binding, articleId, {
			http: nextHttp.http,
		}).commit({
			branch: 'main',
			parents: [base.oid],
			files: { ...long, 'draft/blocks/b7.json': 'changed' },
			message: 'm',
			author: 'a',
		})
		const nextMs = performance.now() - started

		const read = counted(env.ARTIFACTS)
		started = performance.now()
		const files = await versionStore(read.binding, articleId).readFiles(second.oid)
		const readMs = performance.now() - started

		console.log(
			JSON.stringify({
				firstCommit: {
					ms: Math.round(firstMs),
					binding: tally(first.calls),
					http: firstHttp.requests,
				},
				laterCommit: {
					ms: Math.round(nextMs),
					binding: tally(next.calls),
					http: nextHttp.requests,
				},
				readFiles: { ms: Math.round(readMs), binding: tally(read.calls) },
			}),
		)

		expect(Object.keys(files)).toHaveLength(150)
		expect(tally(first.calls)).toEqual({ get: 1, create: 1 })
		expect(firstHttp.requests).toEqual(['GET', 'POST'])
		expect(tally(next.calls)).toEqual({ get: 1, info: 1, createToken: 1 })
		expect(nextHttp.requests).toEqual(['GET', 'POST'])
		// The root, draft, draft/blocks and references trees.
		expect(tally(read.calls)).toEqual({
			get: 1,
			readCommit: 1,
			readTree: 4,
			readBlob: 150,
		})
		// The local simulator answers a blob read in about 25 ms whatever the
		// concurrency, so the 150 reads take seconds here.
	}, 30_000)
})

// These two pin isomorphic-git, not the store, because the store is built on
// what they show: it marks every commit shallow, and it checks the advertised
// head before it sends a pack.
describe('what isomorphic-git does on a push to Artifacts', () => {
	const author = {
		name: 'Pin',
		email: 'pin@scribble.invalid',
		timestamp: 1_700_000_000,
		timezoneOffset: 0,
	}

	/** Writes a commit holding one file into a fresh repo that holds no other object. */
	async function build(text: string, parents: string[], shallow = true) {
		const fs = new MemoryFS()
		const gitdir = '/repo.git'
		await git.init({ fs, gitdir, bare: true, defaultBranch: 'main' })
		const blob = await git.writeBlob({
			fs,
			gitdir,
			blob: new TextEncoder().encode(text),
		})
		const tree = await git.writeTree({
			fs,
			gitdir,
			tree: [{ mode: '100644', path: 'a.txt', oid: blob, type: 'blob' }],
		})
		const oid = await git.writeCommit({
			fs,
			gitdir,
			commit: {
				tree,
				parent: parents,
				author,
				committer: author,
				message: 'm\n',
			},
		})
		if (shallow) await fs.promises.writeFile(`${gitdir}/shallow`, `${oid}\n`)
		return { fs, gitdir, oid }
	}

	/** Pushes with force and no `onPrePush` check, so whatever the remote holds is replaced. */
	async function push(
		name: string,
		branch: string,
		built: Awaited<ReturnType<typeof build>>,
	) {
		using repo = await env.ARTIFACTS.get(name)
		const { remote } = await repo.info()
		const token = await repo.createToken('write', 600)
		await git.writeRef({
			fs: built.fs,
			gitdir: built.gitdir,
			ref: `refs/heads/${branch}`,
			value: built.oid,
			force: true,
		})
		await git.push({
			fs: built.fs,
			gitdir: built.gitdir,
			http: webHttp,
			url: remote,
			ref: branch,
			force: true,
			headers: { Authorization: `Bearer ${token.plaintext}` },
		})
	}

	async function log(name: string, branch: string): Promise<string[]> {
		using repo = await env.ARTIFACTS.get(name)
		return (await repo.log({ ref: branch })).map((commit) => commit.hash)
	}

	async function newRepo(): Promise<string> {
		const name = `pin-${crypto.randomUUID()}`
		await env.ARTIFACTS.create(name, { setDefaultBranch: 'main' })
		return name
	}

	it('needs the shallow marker when a parent is on the remote but is no tip', async () => {
		const name = await newRepo()
		const first = await build('one\n', [])
		await push(name, 'main', first)
		await push(name, 'main', await build('two\n', [first.oid]))

		// A branch from `first`, which main has moved past.
		const unmarked = await build('side\n', [first.oid], false)
		await expect(push(name, 'side', unmarked)).rejects.toMatchObject({
			code: 'NotFoundError',
			data: { what: first.oid },
		})

		const marked = await build('side\n', [first.oid])
		await push(name, 'side', marked)
		expect(await log(name, 'side')).toEqual([marked.oid, first.oid])
	})

	it('overwrites the branch on a forced push that nothing checks against the advertised head', async () => {
		const name = await newRepo()
		const first = await build('one\n', [])
		await push(name, 'main', first)
		await push(name, 'main', await build('two\n', [first.oid]))

		const stale = await build('stale\n', [first.oid])
		await push(name, 'main', stale)

		expect((await log(name, 'main'))[0]).toBe(stale.oid)
	})
})
