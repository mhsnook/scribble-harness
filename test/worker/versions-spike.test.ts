import { env } from 'cloudflare:test'
import git from 'isomorphic-git'
import http from 'isomorphic-git/http/web'
import { describe, expect, it } from 'vitest'

import { MemoryFS } from '../../src/server/versions/memory-fs'

// The spike that settled how the Worker writes to Artifacts, kept as a record of
// what isomorphic-git and the local simulator do. src/server/versions/ is built
// on what these tests show, and versions-store.test.ts holds its contract.

const ZERO = '0000000000000000000000000000000000000000'
const author = {
	name: 'Spike',
	email: 'spike@scribble.invalid',
	timestamp: 1_700_000_000,
	timezoneOffset: 0,
}

type Built = { fs: MemoryFS; gitdir: string; oid: string }

/** Writes one commit into a fresh in-memory repo that holds no other object. */
async function build(
	files: Record<string, string>,
	parents: string[],
	options: { shallow: boolean } = { shallow: true },
): Promise<Built> {
	const fs = new MemoryFS()
	const gitdir = '/repo.git'
	await git.init({ fs, gitdir, bare: true, defaultBranch: 'main' })

	type Dir = { files: Map<string, string>; dirs: Map<string, Dir> }
	const root: Dir = { files: new Map(), dirs: new Map() }
	for (const [path, text] of Object.entries(files)) {
		const parts = path.split('/')
		let dir = root
		for (const part of parts.slice(0, -1)) {
			let next = dir.dirs.get(part)
			if (next === undefined) {
				next = { files: new Map(), dirs: new Map() }
				dir.dirs.set(part, next)
			}
			dir = next
		}
		dir.files.set(parts.at(-1)!, text)
	}
	async function writeDir(dir: Dir): Promise<string> {
		const tree = []
		for (const [path, text] of dir.files) {
			const oid = await git.writeBlob({
				fs,
				gitdir,
				blob: new TextEncoder().encode(text),
			})
			tree.push({ mode: '100644', path, oid, type: 'blob' as const })
		}
		for (const [path, sub] of dir.dirs) {
			tree.push({ mode: '040000', path, oid: await writeDir(sub), type: 'tree' as const })
		}
		return git.writeTree({ fs, gitdir, tree })
	}

	const oid = await git.writeCommit({
		fs,
		gitdir,
		commit: {
			tree: await writeDir(root),
			parent: parents,
			author,
			committer: author,
			message: `${parents.length} parents\n`,
		},
	})
	if (options.shallow) await fs.promises.writeFile(`${gitdir}/shallow`, `${oid}\n`)
	return { fs, gitdir, oid }
}

type PushOptions = {
	/** The head the remote must advertise, checked before any object is sent. */
	expected?: string
	force?: boolean
	/** Runs after discovery and before the pack upload. */
	between?: () => Promise<void>
}

async function push(
	repoName: string,
	branch: string,
	built: Built,
	options: PushOptions = {},
) {
	using repo = await env.ARTIFACTS.get(repoName)
	const { remote } = await repo.info()
	const token = await repo.createToken('write', 600)
	await git.writeRef({
		fs: built.fs,
		gitdir: built.gitdir,
		ref: `refs/heads/${branch}`,
		value: built.oid,
		force: true,
	})
	const requests: string[] = []
	const result = await git.push({
		fs: built.fs,
		gitdir: built.gitdir,
		http: {
			request: (request) => {
				requests.push(`${request.method ?? 'GET'} ${new URL(request.url).pathname}`)
				return http.request(request)
			},
		},
		url: remote,
		ref: branch,
		force: options.force ?? true,
		headers: { Authorization: `Bearer ${token.plaintext}` },
		onPrePush: async ({ remoteRef }) => {
			if (options.expected !== undefined && remoteRef.oid !== options.expected)
				return false
			await options.between?.()
			return true
		},
	})
	return { result, requests, remote }
}

async function newRepo(): Promise<string> {
	const name = `spike-${crypto.randomUUID()}`
	await env.ARTIFACTS.create(name, { setDefaultBranch: 'main' })
	return name
}

function caught(promise: Promise<unknown>): Promise<unknown> {
	return promise.then(
		() => new Error('expected a refusal'),
		(error: unknown) => error,
	)
}

describe('Artifacts from inside workerd', () => {
	it('1. pushes a first commit on main to the loopback remote', async () => {
		const name = await newRepo()
		const first = await build({ 'a.txt': 'one\n' }, [])

		const { result, requests, remote } = await push(name, 'main', first, {
			expected: ZERO,
		})

		expect(remote).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/git\/scribble\/spike-/)
		expect(result.ok).toBe(true)
		// A Bearer header sent up front skips the 401 round trip that onAuth costs.
		expect(requests).toEqual([
			`GET ${new URL(remote).pathname}/info/refs`,
			`POST ${new URL(remote).pathname}/git-receive-pack`,
		])
	})

	it('2. reads the commit back through the binding, without a clone', async () => {
		const name = await newRepo()
		const first = await build({ 'a.txt': 'one\n', 'dir/sub/b.json': '{"é":"ü"}\n' }, [])
		await push(name, 'main', first)

		using repo = await env.ARTIFACTS.get(name)
		expect((await repo.log({ ref: 'main' })).map((c) => c.hash)).toEqual([first.oid])
		const commit = await repo.readCommit(first.oid)
		expect(commit).toMatchObject({ parents: [], author: { name: 'Spike' } })

		const top = await repo.readTree(commit!.treeHash)
		expect(top?.map((e) => [e.name, e.type, e.mode])).toEqual([
			['a.txt', 'blob', '100644'],
			['dir', 'tree', '40000'],
		])
		const dir = top!.find((e) => e.name === 'dir')!
		const sub = (await repo.readTree(dir.hash))!.find((e) => e.name === 'sub')!
		const file = (await repo.readTree(sub.hash))!.find((e) => e.name === 'b.json')!
		expect(await (await repo.readBlob(file.hash))!.text()).toBe('{"é":"ü"}\n')
		const byPath = await repo.readFile({ ref: first.oid, path: 'dir/sub/b.json' })
		expect(await byPath!.text()).toBe('{"é":"ü"}\n')

		// log answers [] for a branch that does not exist and for one that is empty.
		expect(await repo.log({ ref: 'no-such-branch' })).toEqual([])
		expect(await repo.readCommit('1234567890123456789012345678901234567890')).toBeNull()
	})

	it('3. pushes a second commit from a filesystem that never held the parent', async () => {
		const name = await newRepo()
		const first = await build({ 'a.txt': 'one\n' }, [])
		await push(name, 'main', first)

		// No shallow marker and no force: this works while the parent is the tip the
		// remote advertises, because isomorphic-git stops its walk there.
		const plain = await build({ 'a.txt': 'two\n' }, [first.oid], { shallow: false })
		const { requests } = await push(name, 'main', plain, {
			expected: first.oid,
			force: false,
		})
		expect(requests).toHaveLength(2)

		using repo = await env.ARTIFACTS.get(name)
		expect((await repo.log({ ref: 'main' })).map((c) => c.hash)).toEqual([
			plain.oid,
			first.oid,
		])
	})

	it('3b. needs the shallow marker when a parent is on the remote but is no tip', async () => {
		const name = await newRepo()
		const first = await build({ 'a.txt': 'one\n' }, [])
		await push(name, 'main', first)
		const second = await build({ 'a.txt': 'two\n' }, [first.oid])
		await push(name, 'main', second)

		// A branch from `first`, which main has moved past.
		const unmarked = await build({ 'a.txt': 'side\n' }, [first.oid], { shallow: false })
		const error = await caught(push(name, 'side', unmarked))
		expect(error).toMatchObject({ code: 'NotFoundError', data: { what: first.oid } })

		const marked = await build({ 'a.txt': 'side\n' }, [first.oid])
		await push(name, 'side', marked, { expected: ZERO })
		using repo = await env.ARTIFACTS.get(name)
		expect((await repo.log({ ref: 'side' })).map((c) => c.hash)).toEqual([
			marked.oid,
			first.oid,
		])
	})

	it('3c. refuses a parent the remote does not hold', async () => {
		const name = await newRepo()
		const orphan = await build({ 'a.txt': 'one\n' }, [
			'1234567890123456789012345678901234567890',
		])

		const error = await caught(push(name, 'main', orphan))

		expect(error).toMatchObject({
			code: 'GitPushError',
			data: {
				result: {
					refs: { 'refs/heads/main': { ok: false, error: 'missing necessary objects' } },
				},
			},
		})
	})

	it('4. creates a second branch from a commit on main', async () => {
		const name = await newRepo()
		const first = await build({ 'a.txt': 'one\n' }, [])
		await push(name, 'main', first)

		const side = await build({ 'a.txt': 'one\n', 'c.txt': 'side\n' }, [first.oid])
		await push(name, 'rev-1', side, { expected: ZERO })

		using repo = await env.ARTIFACTS.get(name)
		expect((await repo.log({ ref: 'rev-1' })).map((c) => c.hash)).toEqual([
			side.oid,
			first.oid,
		])
		expect((await repo.log({ ref: 'main' })).map((c) => c.hash)).toEqual([first.oid])
	})

	it('5. writes a merge commit with both heads as parents', async () => {
		const name = await newRepo()
		const first = await build({ 'a.txt': 'one\n' }, [])
		await push(name, 'main', first)
		const main = await build({ 'a.txt': 'two\n' }, [first.oid])
		await push(name, 'main', main)
		const side = await build({ 'a.txt': 'one\n', 'c.txt': 'side\n' }, [first.oid])
		await push(name, 'rev-1', side)

		const merge = await build({ 'a.txt': 'two\n', 'c.txt': 'side\n' }, [
			main.oid,
			side.oid,
		])
		await push(name, 'main', merge, { expected: main.oid })

		using repo = await env.ARTIFACTS.get(name)
		expect((await repo.readCommit(merge.oid))?.parents).toEqual([main.oid, side.oid])
		// log follows the first parent only.
		expect((await repo.log({ ref: 'main' })).map((c) => c.hash)).toEqual([
			merge.oid,
			main.oid,
			first.oid,
		])
	})

	describe('6. a push against a stale parent', () => {
		it('is cancelled before upload when the advertised head differs', async () => {
			const name = await newRepo()
			const first = await build({ 'a.txt': 'one\n' }, [])
			await push(name, 'main', first)
			const moved = await build({ 'a.txt': 'two\n' }, [first.oid])
			await push(name, 'main', moved)

			const stale = await build({ 'a.txt': 'stale\n' }, [first.oid])
			const error = await caught(push(name, 'main', stale, { expected: first.oid }))

			expect(error).toMatchObject({ code: 'UserCanceledError' })
			using repo = await env.ARTIFACTS.get(name)
			expect((await repo.log({ ref: 'main' }))[0]?.hash).toBe(moved.oid)
		})

		it('overwrites the branch when nothing checks the advertised head', async () => {
			const name = await newRepo()
			const first = await build({ 'a.txt': 'one\n' }, [])
			await push(name, 'main', first)
			const moved = await build({ 'a.txt': 'two\n' }, [first.oid])
			await push(name, 'main', moved)

			const stale = await build({ 'a.txt': 'stale\n' }, [first.oid])
			await push(name, 'main', stale)

			using repo = await env.ARTIFACTS.get(name)
			expect((await repo.log({ ref: 'main' }))[0]?.hash).toBe(stale.oid)
		})

		it('is refused by the remote when the branch moves between discovery and upload', async () => {
			const name = await newRepo()
			const first = await build({ 'a.txt': 'one\n' }, [])
			await push(name, 'main', first)

			const racer = await build({ 'a.txt': 'racer\n' }, [first.oid])
			const loser = await build({ 'a.txt': 'loser\n' }, [first.oid])
			const error = await caught(
				push(name, 'main', loser, {
					expected: first.oid,
					between: async () => {
						await push(name, 'main', racer, { expected: first.oid })
					},
				}),
			)

			expect(error).toMatchObject({
				code: 'GitPushError',
				data: {
					result: {
						refs: { 'refs/heads/main': { ok: false, error: 'failed to update ref' } },
					},
				},
			})
			using repo = await env.ARTIFACTS.get(name)
			expect((await repo.log({ ref: 'main' }))[0]?.hash).toBe(racer.oid)
		})
	})
})
