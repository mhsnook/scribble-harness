/**
 * A filesystem held in memory, for isomorphic-git, because a Worker has no disk.
 *
 * Serves `readFile`, `writeFile`, `unlink`, `readdir`, `mkdir`, `rmdir`, `stat`,
 * `lstat`, `readlink` and `symlink` on `fs.promises`, because isomorphic-git calls
 * each of them. Every throw goes through `fsError` and carries a code, because
 * isomorphic-git reads `error.code` to tell a missing path (`ENOENT`, `ENOTDIR`)
 * from a real failure, and an error without a code stops a commit. Written here
 * rather than taken from Cloudflare's isomorphic-git example, because that helper
 * has neither the link methods nor the codes, and fails with isomorphic-git 1.45.
 */

type Entry =
	| { kind: 'dir'; children: Set<string>; mtimeMs: number }
	| { kind: 'file'; data: Uint8Array; mtimeMs: number }

type FsCode =
	| 'ENOENT'
	| 'ENOTDIR'
	| 'EISDIR'
	| 'ENOTEMPTY'
	| 'EEXIST'
	| 'EINVAL'
	| 'ENOSYS'

function fsError(code: FsCode, path: string): Error {
	return Object.assign(new Error(`${code}: ${path}`), { code })
}

class MemoryStats {
	readonly #entry: Entry

	constructor(entry: Entry) {
		this.#entry = entry
	}

	get size() {
		return this.#entry.kind === 'file' ? this.#entry.data.byteLength : 0
	}

	get mtimeMs() {
		return this.#entry.mtimeMs
	}

	get ctimeMs() {
		return this.#entry.mtimeMs
	}

	get mode() {
		return this.#entry.kind === 'file' ? 0o100644 : 0o040000
	}

	// Zero, because isomorphic-git only copies these into the index it keeps for a
	// working tree, and a bare repo has none.
	readonly dev = 0
	readonly ino = 0
	readonly uid = 0
	readonly gid = 0

	isFile() {
		return this.#entry.kind === 'file'
	}

	isDirectory() {
		return this.#entry.kind === 'dir'
	}

	isSymbolicLink() {
		return false
	}
}

function normalize(input: string): string {
	const segments: string[] = []
	for (const part of input.split('/')) {
		if (part === '' || part === '.') continue
		if (part === '..') segments.pop()
		else segments.push(part)
	}
	return `/${segments.join('/')}`
}

function parentOf(path: string): string {
	const segments = normalize(path).split('/').filter(Boolean)
	segments.pop()
	return `/${segments.join('/')}`
}

function baseName(path: string): string {
	return normalize(path).split('/').filter(Boolean).pop() ?? ''
}

export class MemoryFS {
	readonly #entries = new Map<string, Entry>([
		['/', { kind: 'dir', children: new Set(), mtimeMs: Date.now() }],
	])

	readonly promises = {
		readFile: this.readFile.bind(this),
		writeFile: this.writeFile.bind(this),
		unlink: this.unlink.bind(this),
		readdir: this.readdir.bind(this),
		mkdir: this.mkdir.bind(this),
		rmdir: this.rmdir.bind(this),
		stat: this.stat.bind(this),
		lstat: this.stat.bind(this),
		readlink: this.readlink.bind(this),
		symlink: this.symlink.bind(this),
	}

	#entry(path: string): Entry {
		const entry = this.#entries.get(normalize(path))
		if (entry === undefined) {
			// Answers ENOTDIR when a parent on the path is a file, because
			// isomorphic-git tells that case apart from a missing path.
			const parent = this.#entries.get(parentOf(path))
			throw fsError(parent?.kind === 'file' ? 'ENOTDIR' : 'ENOENT', path)
		}
		return entry
	}

	#dir(path: string): Extract<Entry, { kind: 'dir' }> {
		const entry = this.#entry(path)
		if (entry.kind !== 'dir') throw fsError('ENOTDIR', path)
		return entry
	}

	async mkdir(path: string, options?: { recursive?: boolean } | number): Promise<void> {
		const target = normalize(path)
		if (target === '/') return
		const existing = this.#entries.get(target)
		if (existing !== undefined) {
			if (existing.kind === 'file') throw fsError('EEXIST', path)
			return
		}
		const parent = parentOf(target)
		if (!this.#entries.has(parent)) {
			const recursive = typeof options === 'object' && options.recursive === true
			if (!recursive) throw fsError('ENOENT', parent)
			await this.mkdir(parent, { recursive: true })
		}
		this.#dir(parent).children.add(baseName(target))
		this.#entries.set(target, { kind: 'dir', children: new Set(), mtimeMs: Date.now() })
	}

	async writeFile(path: string, data: string | Uint8Array): Promise<void> {
		const target = normalize(path)
		await this.mkdir(parentOf(target), { recursive: true })
		if (this.#entries.get(target)?.kind === 'dir') throw fsError('EISDIR', path)
		const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data
		this.#dir(parentOf(target)).children.add(baseName(target))
		this.#entries.set(target, { kind: 'file', data: bytes, mtimeMs: Date.now() })
	}

	async readFile(
		path: string,
		options?: string | { encoding?: string },
	): Promise<Uint8Array | string> {
		const entry = this.#entry(path)
		if (entry.kind !== 'file') throw fsError('EISDIR', path)
		const encoding = typeof options === 'string' ? options : options?.encoding
		return encoding === undefined ? entry.data : new TextDecoder().decode(entry.data)
	}

	async readdir(path: string): Promise<string[]> {
		return [...this.#dir(path).children].sort()
	}

	async unlink(path: string): Promise<void> {
		const target = normalize(path)
		if (this.#entry(target).kind !== 'file') throw fsError('EISDIR', path)
		this.#entries.delete(target)
		this.#dir(parentOf(target)).children.delete(baseName(target))
	}

	async rmdir(path: string): Promise<void> {
		const target = normalize(path)
		if (this.#dir(target).children.size > 0) throw fsError('ENOTEMPTY', path)
		this.#entries.delete(target)
		this.#dir(parentOf(target)).children.delete(baseName(target))
	}

	async stat(path: string): Promise<MemoryStats> {
		return new MemoryStats(this.#entry(path))
	}

	// No path here is a link, so readlink fails on every path, as Node's does on
	// a path that is not a link.
	async readlink(path: string): Promise<never> {
		this.#entry(path)
		throw fsError('EINVAL', path)
	}

	async symlink(_target: string, path: string): Promise<never> {
		throw fsError('ENOSYS', path)
	}
}
