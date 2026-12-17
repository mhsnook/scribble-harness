import type { BlockJson, BlockRow } from '../../src/shared/draft'
import type { Reference } from '../../src/shared/plan'
import type { Comment, Revision, Version } from '../../src/shared/revision'
import type { Snapshot } from '../../src/shared/version'
import { draftParagraphs, plan } from './content'

/**
 * The Versions, Revisions and Comments of "Why Cities Stopped Building", for the
 * Revisions screens. The history it tells:
 *
 * 1. Version 1 and 2 of the Draft, the second adding the review section.
 * 2. "Quote the officer" — Accepted, which wrote Version 3.
 * 3. "Ground the delay figures" — submitted against Version 3, with Comments
 *    and an open Source request. It changes, adds, removes and moves paragraphs.
 * 4. "Open on the hearing" — submitted against Version 2, and it changes the
 *    opening the Draft has changed since, so Accepting it meets Conflicts.
 * 5. "Cut the closing question" — Declined.
 * 6. "Add the housing starts" — still being written.
 *
 * The Draft has one change since Version 3, so Accepting saves a Version first.
 * Timestamps are written out, so every story draws the same dates.
 */

/* Blocks ------------------------------------------------------------------- */

type Mark = 'bold' | 'italic'

/** Text with marks: plain strings, or `[text, mark]` pairs. */
function inline(...parts: (string | [string, Mark])[]): BlockJson[] {
	return parts.map((part) =>
		typeof part === 'string'
			? { type: 'text', text: part }
			: { type: 'text', text: part[0], marks: [{ type: part[1] }] },
	)
}

const paragraph = (...parts: (string | [string, Mark])[]): BlockJson => ({
	type: 'paragraph',
	content: inline(...parts),
})

const heading = (text: string): BlockJson => ({
	type: 'heading',
	attrs: { level: 2 },
	content: inline(text),
})

const list = (...items: string[]): BlockJson => ({
	type: 'bulletList',
	content: items.map((item) => ({ type: 'listItem', content: [paragraph(item)] })),
})

const quote = (text: string): BlockJson => ({
	type: 'blockquote',
	content: [paragraph(text)],
})

/** Every Block any Version holds, by id. A Block's later wording is its own
 * entry, so each Version below names exactly the words it held. */
const blocks = {
	opening: heading('The year the cranes stopped'),
	openingNow: heading('The year the cranes came down'),
	openingHearing: heading('A hearing that ran past midnight'),

	cranesFirst: paragraph(
		'The crane index is a silly measure and everybody in the trade uses it anyway. You stand on a roof somewhere in the centre of the city, you turn slowly, and you count the cranes you can see. In 2006 the number for this city was thirty-one. Last spring it was four.',
	),
	cranes: paragraph(draftParagraphs[0]),
	cranesBold: paragraph(
		'The crane index is a silly measure and everybody in the trade uses it anyway. You stand on a roof somewhere central, you turn slowly, and you count. In 2006 the number for this city was ',
		['thirty-one', 'bold'],
		'. Last spring it was ',
		['four', 'bold'],
		', and one of those was taking another crane down.',
	),
	cranesHearing: paragraph(
		'Last spring, at a planning hearing that ran past midnight, a retired engineer asked the committee how many cranes it could see from the town hall roof. The answer was four. In 2006 it was thirty-one.',
	),

	decision: paragraph(
		'What replaced the cranes was not a decision. Nobody voted to stop building. Instead the city acquired, one reasonable amendment at a time, a review process with eleven separate points at which a single objection can reset the clock.',
	),

	review: heading('How review became the process'),

	figures: paragraph(
		'Between 2012 and 2022 the median time from a complete application to a decision for a mid-rise building rose from nine months to twenty-seven, while the number of applications stayed roughly flat. The process did not get busier. It got longer.',
	),
	figuresSourced: paragraph(
		'Between 2012 and 2022 the median time from a complete application to a decision for a mid-rise building rose from nine months to twenty-seven, according to permit records from six mid-sized cities, while the number of applications stayed flat. The process did not get busier. It got slower.',
	),

	points: list(
		'a pre-application meeting with planning officers',
		'a design review board, which meets monthly',
		'a heritage consultation',
		'a neighbourhood notice with a thirty-day comment window',
		'an appeal to the planning commission, open to anyone who commented',
	),
	pointsLonger: list(
		'a pre-application meeting with planning officers',
		'a design review board, which meets once a month',
		'a second design review, if the first asks for changes',
		'a heritage consultation',
		'a neighbourhood notice with a thirty-day comment window',
		'an appeal to the planning commission, open to anyone who commented',
	),

	developers: paragraph(draftParagraphs[2]),

	officer: quote(
		'We did not decide to stop building. We decided, forty separate times, that this particular building could wait.',
	),

	cost: heading('Who actually pays for the delay'),

	carrying: paragraph(
		'A stalled mid-rise costs its developer roughly £4,100 a week in interest, insurance and site security, according to a 2021 study of discretionary review. Over eighteen extra months that is more than £300,000 before a single flat is sold.',
	),

	lenders: paragraph(
		'Lenders have learned to price this in. A developer who applied in 2022 told me the bank added a delay premium to the loan before the application was even complete, on the assumption that it would sit in review for at least a year.',
	),

	middle: paragraph(
		'The four-to-twelve-unit building has been legislated out of existence in most of the city. It is too large to slip through as a house extension and too small to carry the cost of a year in review.',
	),

	hearing: paragraph(
		'Which brings us to the question nobody at the hearing is asked to answer: ',
		['who pays for the building that was never built?', 'italic'],
	),

	starts: paragraph(
		'The official series says the same thing more quietly. Housing starts in the city fell in eleven of the last fourteen quarters, and the fall was steepest in buildings of between five and twenty homes.',
	),
}

type BlockName = keyof typeof blocks

/** A Version's Blocks as `[block id, wording]`, in reading order. The id is
 * what the Draft keys a paragraph by, so it holds across rewordings. */
type Layout = [id: string, wording: BlockName][]

/* References -------------------------------------------------------------- */

/** The Plan's References, with two more the Source requests are answered from. */
export const revisionReferences: Reference[] = [
	...plan.references,
	{
		id: 'ref-lending',
		type: 'link',
		provenance: { type: 'writer' },
		source: {
			title: 'Construction lending when permits run late',
			author: 'D. Fairweather',
			publication: 'Housing Finance Review',
			year: 2024,
		},
		nodeId: 'sec-cost',
		note: 'Survey of 40 lenders: most add a margin to development loans in cities with long review times.',
	},
	{
		id: 'ref-starts',
		type: 'link',
		provenance: { type: 'offer', offerId: 'offer-starts' },
		source: {
			title: 'Housing starts, quarterly series',
			publication: 'Office for Statistics',
			year: 2024,
		},
		nodeId: 'sec-cranes',
	},
]

/* History ------------------------------------------------------------------ */

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
const T = Date.UTC(2026, 10, 2, 9)

/** A seeded oid: 40 hex characters, never shown. The Draft's Versions are 1 to
 * 3; a Revision's are numbered from 10 up. */
export const oid = (n: number) => `5eed${n.toString(16).padStart(36, '0')}`

const draftLayouts = {
	v1: [
		['b-opening', 'opening'],
		['b-cranes', 'cranesFirst'],
		['b-decision', 'decision'],
		['b-cost', 'cost'],
		['b-carrying', 'carrying'],
		['b-hearing', 'hearing'],
	],
	v2: [
		['b-opening', 'opening'],
		['b-cranes', 'cranesFirst'],
		['b-decision', 'decision'],
		['b-review', 'review'],
		['b-figures', 'figures'],
		['b-points', 'points'],
		['b-developers', 'developers'],
		['b-cost', 'cost'],
		['b-carrying', 'carrying'],
		['b-middle', 'middle'],
		['b-hearing', 'hearing'],
	],
	v3: [
		['b-opening', 'opening'],
		['b-cranes', 'cranes'],
		['b-decision', 'decision'],
		['b-review', 'review'],
		['b-figures', 'figures'],
		['b-points', 'points'],
		['b-developers', 'developers'],
		['b-officer', 'officer'],
		['b-cost', 'cost'],
		['b-carrying', 'carrying'],
		['b-middle', 'middle'],
		['b-hearing', 'hearing'],
	],
} satisfies Record<string, Layout>

/** The Draft now: Version 3 with a new heading the writer has not saved. */
const draftNow: Layout = draftLayouts.v3.map(([id, wording]) =>
	id === 'b-opening' ? [id, 'openingNow'] : [id, wording],
)

const withChanges = (
	layout: Layout,
	changes: Partial<Record<string, BlockName>>,
): Layout => layout.map(([id, wording]) => [id, changes[id] ?? wording])

const revisionLayouts = {
	figuresFirst: withChanges(draftLayouts.v3, {
		'b-figures': 'figuresSourced',
		'b-points': 'pointsLonger',
	}),
	figures: [
		['b-opening', 'opening'],
		['b-cranes', 'cranesBold'],
		['b-decision', 'decision'],
		['b-review', 'review'],
		['b-figures', 'figuresSourced'],
		['b-points', 'pointsLonger'],
		['b-developers', 'developers'],
		['b-officer', 'officer'],
		['b-cost', 'cost'],
		['b-middle', 'middle'],
		['b-carrying', 'carrying'],
		['b-lenders', 'lenders'],
	],
	hearing: withChanges(draftLayouts.v2, {
		'b-opening': 'openingHearing',
		'b-cranes': 'cranesHearing',
	}),
	officer: (() => {
		const layout = withChanges(draftLayouts.v2, { 'b-cranes': 'cranes' })
		layout.splice(7, 0, ['b-officer', 'officer'])
		return layout
	})(),
	cut: draftLayouts.v2.filter(([id]) => id !== 'b-hearing'),
	starts: (() => {
		const layout: Layout = [...draftLayouts.v3]
		layout.splice(2, 0, ['b-starts', 'starts'])
		return layout
	})(),
} satisfies Record<string, Layout>

export function rowsOf(layout: Layout): BlockRow[] {
	return layout.map(([id, wording], index) => ({
		id,
		ord: index + 1,
		json: blocks[wording],
	}))
}

function snapshotOf(layout: Layout): Snapshot {
	return {
		order: layout.map(([id]) => id),
		blocks: Object.fromEntries(layout.map(([id, wording]) => [id, blocks[wording]])),
		references: Object.fromEntries(
			revisionReferences.map((reference) => [reference.id, reference]),
		),
	}
}

type Saved = { version: Version; layout: Layout }

function saved(
	n: number,
	revisionId: string | null,
	message: string,
	author: string,
	at: number,
	layout: Layout,
	parents: number[],
	acceptedRevisionId: string | null = null,
): Saved {
	return {
		version: {
			oid: oid(n),
			revisionId,
			message,
			author,
			parentOids: parents.map(oid),
			acceptedRevisionId,
			createdAt: at,
		},
		layout,
	}
}

const history: Saved[] = [
	saved(1, null, 'First full draft', 'Priya', T, draftLayouts.v1, []),
	saved(2, null, 'Add the review section', 'Priya', T + 3 * DAY, draftLayouts.v2, [1]),
	saved(
		20,
		'rev-hearing',
		'Open on the hearing',
		'Tomás',
		T + 3 * DAY + 3 * HOUR,
		revisionLayouts.hearing,
		[2],
	),
	saved(
		40,
		'rev-cut',
		'Cut the closing question',
		'Sam',
		T + 4 * DAY + HOUR,
		revisionLayouts.cut,
		[2],
	),
	saved(
		30,
		'rev-officer',
		'Quote the planning officer, and tighten the crane count',
		'Sam',
		T + 4 * DAY + 4 * HOUR,
		revisionLayouts.officer,
		[2],
	),
	saved(
		3,
		null,
		'Accept “Quote the officer”',
		'Priya',
		T + 6 * DAY,
		draftLayouts.v3,
		[2, 30],
		'rev-officer',
	),
	saved(
		10,
		'rev-figures',
		'Rework the approval figures',
		'Priya',
		T + 7 * DAY + 2 * HOUR,
		revisionLayouts.figuresFirst,
		[3],
	),
	saved(
		11,
		'rev-figures',
		'Move the missing middle up, and add the lenders',
		'Priya',
		T + 8 * DAY,
		revisionLayouts.figures,
		[10],
	),
	saved(
		50,
		'rev-starts',
		'Add the housing starts figure',
		'Priya',
		T + 10 * DAY + HOUR,
		revisionLayouts.starts,
		[3],
	),
]

function revision(
	fields: Pick<Revision, 'id' | 'title' | 'author' | 'state'> & Partial<Revision>,
): Revision {
	return {
		baseOid: oid(3),
		headOid: null,
		mergedOid: null,
		createdAt: T,
		updatedAt: T,
		submittedAt: null,
		decidedAt: null,
		decidedBy: null,
		...fields,
	}
}

const revisions: Revision[] = [
	revision({
		id: 'rev-figures',
		title: 'Ground the delay figures in the sources',
		description:
			'The approval figures now say where they come from, the list of review stages is complete, and the cost section ends on the lenders rather than on a question.',
		author: 'Priya',
		state: 'submitted',
		headOid: oid(11),
		createdAt: T + 7 * DAY,
		updatedAt: T + 8 * DAY + 2 * HOUR,
		submittedAt: T + 8 * DAY + 2 * HOUR,
	}),
	revision({
		id: 'rev-hearing',
		title: 'Open on the hearing',
		description:
			'Starts with the engineer at the hearing, and lets the crane count follow.',
		author: 'Tomás',
		state: 'submitted',
		baseOid: oid(2),
		headOid: oid(20),
		createdAt: T + 3 * DAY + 2 * HOUR,
		updatedAt: T + 3 * DAY + 4 * HOUR,
		submittedAt: T + 3 * DAY + 4 * HOUR,
	}),
	revision({
		id: 'rev-starts',
		title: 'Add the housing starts',
		author: 'Priya',
		state: 'drafting',
		headOid: oid(50),
		createdAt: T + 10 * DAY,
		updatedAt: T + 10 * DAY + HOUR,
	}),
	revision({
		id: 'rev-officer',
		title: 'Quote the officer',
		author: 'Sam',
		state: 'accepted',
		baseOid: oid(2),
		headOid: oid(30),
		mergedOid: oid(3),
		createdAt: T + 4 * DAY + 3 * HOUR,
		updatedAt: T + 6 * DAY,
		submittedAt: T + 4 * DAY + 5 * HOUR,
		decidedAt: T + 6 * DAY,
		decidedBy: 'Priya',
	}),
	revision({
		id: 'rev-cut',
		title: 'Cut the closing question',
		author: 'Sam',
		state: 'declined',
		baseOid: oid(2),
		headOid: oid(40),
		createdAt: T + 4 * DAY,
		updatedAt: T + 5 * DAY,
		submittedAt: T + 4 * DAY + 2 * HOUR,
		decidedAt: T + 5 * DAY,
		decidedBy: 'Tomás',
	}),
]

function comment(
	fields: Pick<Comment, 'id' | 'revisionId' | 'body' | 'author' | 'createdAt'> &
		Partial<Comment>,
): Comment {
	return {
		type: 'comment',
		anchor: { kind: 'article' },
		state: 'open',
		parentId: null,
		referenceId: null,
		versionOid: oid(11),
		resolvedAt: null,
		resolvedBy: null,
		...fields,
	}
}

const on = (...blockIds: string[]) => ({ kind: 'blocks' as const, blockIds })

const comments: Comment[] = [
	comment({
		id: 'c-median',
		revisionId: 'rev-figures',
		anchor: on('b-figures'),
		body: 'Is twenty-seven months the median or the mean? The Quarterly report gives both.',
		author: 'Tomás',
		versionOid: oid(10),
		createdAt: T + 7 * DAY + 5 * HOUR,
	}),
	comment({
		id: 'c-median-reply',
		revisionId: 'rev-figures',
		anchor: on('b-figures'),
		body: 'The median. The sentence says so now.',
		author: 'Priya',
		parentId: 'c-median',
		createdAt: T + 8 * DAY + HOUR,
	}),
	comment({
		id: 'c-heritage',
		revisionId: 'rev-figures',
		anchor: on('b-points'),
		body: 'Heritage consultation only applies inside conservation areas. Worth saying?',
		author: 'Sam',
		state: 'resolved',
		createdAt: T + 8 * DAY + 3 * HOUR,
		resolvedAt: T + 8 * DAY + 5 * HOUR,
		resolvedBy: 'Priya',
	}),
	comment({
		id: 'c-flat',
		revisionId: 'rev-figures',
		type: 'source_request',
		anchor: on('b-figures'),
		body: 'Where does “stayed flat” come from?',
		author: 'Sam',
		state: 'resolved',
		referenceId: 'ref-throughput',
		createdAt: T + 8 * DAY + 4 * HOUR,
		resolvedAt: T + 8 * DAY + 6 * HOUR,
		resolvedBy: 'Priya',
	}),
	comment({
		id: 'c-premium',
		revisionId: 'rev-figures',
		type: 'source_request',
		anchor: on('b-lenders'),
		body: 'What supports the delay premium? One developer’s account is not enough for “lenders have learned”.',
		author: 'Tomás',
		createdAt: T + 9 * DAY,
	}),
	comment({
		id: 'c-overall',
		revisionId: 'rev-figures',
		body: 'This reads well. The source for the lenders paragraph is the one thing I need before I’d Accept it.',
		author: 'Tomás',
		createdAt: T + 9 * DAY + HOUR,
	}),
	comment({
		id: 'c-closing',
		revisionId: 'rev-cut',
		body: 'The closing question is the turn into the next section. I’d keep it.',
		author: 'Tomás',
		versionOid: oid(40),
		createdAt: T + 4 * DAY + 20 * HOUR,
	}),
]

/* Seeds -------------------------------------------------------------------- */

export type RevisionsSeed = {
	/** The Draft table now. */
	draft: BlockRow[]
	references: Reference[]
	versions: Version[]
	/** Each Version's content, by oid. */
	snapshots: Record<string, Snapshot>
	revisions: Revision[]
	/** Each Revision's own copy of the Draft, by Revision id. */
	revisionBlocks: Record<string, BlockRow[]>
	comments: Comment[]
}

/** The whole history above. */
export function seededRevisions(): RevisionsSeed {
	const headLayout = (revisionId: string) =>
		history.findLast((one) => one.version.revisionId === revisionId)?.layout ?? []

	return {
		draft: rowsOf(draftNow),
		references: revisionReferences,
		versions: history.map((one) => one.version),
		snapshots: Object.fromEntries(
			history.map((one) => [one.version.oid, snapshotOf(one.layout)]),
		),
		revisions,
		revisionBlocks: Object.fromEntries(
			revisions.map((one) => [one.id, rowsOf(headLayout(one.id))]),
		),
		comments,
	}
}

/** An Article with a Draft and nothing saved yet. */
export function emptyRevisions(): RevisionsSeed {
	return {
		draft: rowsOf(draftLayouts.v2),
		references: revisionReferences,
		versions: [],
		snapshots: {},
		revisions: [],
		revisionBlocks: {},
		comments: [],
	}
}
