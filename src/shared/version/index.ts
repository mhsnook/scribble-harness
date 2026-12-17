// A Version's content: the snapshot it is read into, the files it is stored as, the
// Redline between two of them, and the merge that Accepting runs. Pure, so the Article
// Agent and the client compute the same answer from the same snapshots.

export * from './files'
export * from './merge'
export * from './redline'
export {
	canonicalJson,
	emptySnapshot,
	sameJson,
	type Snapshot,
	snapshotFromBlocks,
	snapshotToBlocks,
} from './snapshot'
