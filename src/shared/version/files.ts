import { z } from 'zod'

import { blockRowSchema, type BlockJson } from '../draft'
import { idSchema, type Reference, referenceSchema } from '../plan/schema'
import { canonicalJson, type Snapshot } from './snapshot'

/**
 * A Version's files: path to file text. This module is the only place that names a
 * path — `docs/revisions.md`, "What a Version holds".
 */
export type VersionFiles = Record<string, string>

export const ORDER_PATH = 'draft/order.json'
const BLOCKS_DIR = 'draft/blocks/'
const REFERENCES_DIR = 'references/'

export function blockPath(id: string): string {
	return `${BLOCKS_DIR}${id}.json`
}

export function referencePath(id: string): string {
	return `${REFERENCES_DIR}${id}.json`
}

/** A Block or Reference id becomes one file name, so it may not hold a slash or
 * be a name the filesystem reserves. The UUIDs the app mints always pass. */
const fileIdPattern = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/

function checkFileId(id: string, what: 'Block' | 'Reference'): void {
	if (!fileIdPattern.test(id)) {
		throw new Error(
			`${what} "${id}" cannot be saved in a Version, because its id is not a plain file name.`,
		)
	}
}

/**
 * The files that hold a snapshot. Every file is canonical JSON, so equal content gives
 * byte-equal text. `order.json` is an array with one id per line.
 */
export function snapshotToFiles(snapshot: Snapshot): VersionFiles {
	const files: VersionFiles = { [ORDER_PATH]: canonicalJson(snapshot.order) }

	for (const id of snapshot.order) {
		checkFileId(id, 'Block')
		files[blockPath(id)] = canonicalJson(snapshot.blocks[id])
	}

	for (const reference of Object.values(snapshot.references)) {
		checkFileId(reference.id, 'Reference')
		files[referencePath(reference.id)] = canonicalJson(reference)
	}

	return files
}

const orderSchema = z.array(idSchema).refine((ids) => new Set(ids).size === ids.length, {
	error: 'An id appears twice.',
})
const blockJsonSchema = blockRowSchema.shape.json

/**
 * The snapshot a Version's files hold. Throws a sentence naming the file when one the
 * snapshot needs is missing or malformed.
 *
 * A file this reader does not know is ignored, and so is a Block file that `order.json`
 * does not list, so that a Version written by a newer build still opens.
 */
export function snapshotFromFiles(files: VersionFiles): Snapshot {
	const orderText = files[ORDER_PATH]
	if (orderText === undefined) {
		throw new Error(
			`This Version has no ${ORDER_PATH}, so its Blocks have no reading order.`,
		)
	}
	const order = parseFile(ORDER_PATH, orderText, orderSchema)

	const blocks: Record<string, BlockJson> = {}
	for (const id of order) {
		const path = blockPath(id)
		const text = files[path]
		if (text === undefined) {
			throw new Error(`${ORDER_PATH} lists Block ${id}, but this Version has no ${path}.`)
		}
		blocks[id] = parseFile(path, text, blockJsonSchema) as BlockJson
	}

	const references: Record<string, Reference> = {}
	for (const [path, text] of Object.entries(files)) {
		const id = referenceIdOf(path)
		if (id === null) continue

		const reference = parseFile(path, text, referenceSchema)
		if (reference.id !== id) {
			throw new Error(
				`${path} holds Reference ${reference.id}, which belongs in another file.`,
			)
		}
		references[id] = reference
	}

	return { order, blocks, references }
}

function referenceIdOf(path: string): string | null {
	if (!path.startsWith(REFERENCES_DIR) || !path.endsWith('.json')) return null

	const id = path.slice(REFERENCES_DIR.length, -'.json'.length)

	return fileIdPattern.test(id) ? id : null
}

function parseFile<T>(path: string, text: string, schema: z.ZodType<T>): T {
	let value: unknown
	try {
		value = JSON.parse(text)
	} catch {
		throw new Error(`${path} is not JSON, so this Version cannot be read.`)
	}

	const parsed = schema.safeParse(value)
	if (!parsed.success) {
		throw new Error(
			`${path} does not hold what this Version needs there: ${z.prettifyError(parsed.error)}`,
		)
	}

	return parsed.data
}
