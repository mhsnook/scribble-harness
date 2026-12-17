import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'

import { ArticleBar } from '../../src/client/components/ArticleBar'
import { Frame, FrameBody } from '../../src/client/components/Frame'
import { ArticleDraftPanel } from '../../src/client/draft/ArticleDraftPanel'
import { ArticleProvider, type DraftStore } from '../../src/client/lib/article'
import type { BlockRow } from '../../src/shared/draft'
import type { Note } from '../../src/shared/note'
import { ARTICLE_TITLE } from '../mock/content'
import { memoryArticle, memoryDraftStore } from '../mock/MockArticle'

const meta = {
	title: 'Panels/Draft',
	parameters: { layout: 'centered' },
} satisfies Meta

export default meta
type Story = StoryObj<typeof meta>

const para = (id: string, ord: number, text: string): BlockRow => ({
	id,
	ord,
	json: {
		type: 'paragraph',
		attrs: { 'block-id': id },
		content: [{ type: 'text', text }],
	},
})

const SEEDED: BlockRow[] = [
	para('b2', 2, 'Officers put the cost at £2.4m, which has not been published.'),
	para('b1', 1, 'The council voted on Tuesday to extend the scheme.'),
]

/** Built once: this screen reads no Offers, Notes or Rounds, and the collections
 * behind them should not be rebuilt on every keystroke. */
const others = memoryArticle()

/** Only the Draft's half of the Article seam; nothing here reads the Plan.
 * `seam` is given where a story needs Notes in the margin. */
function DraftScreen({
	store,
	seam = others,
}: {
	store: DraftStore
	seam?: typeof others
}) {
	return (
		<ArticleProvider
			value={{
				...seam,
				draft: store,
				plan: { plan: null, edit: () => null, refusal: null, rejected: null },
			}}
		>
			<Frame width={720}>
				<ArticleBar title={ARTICLE_TITLE} open={['draft']} status="esc" divided={false} />
				<FrameBody className="h-[24rem]" row>
					<ArticleDraftPanel />
				</FrameBody>
			</Frame>
		</ArticleProvider>
	)
}

const surface = (canvas: HTMLElement) =>
	canvas.querySelector<HTMLElement>('.ProseMirror') as HTMLElement

const blockIds = (canvas: HTMLElement) =>
	[...canvas.querySelectorAll('[data-block-id]')].map(
		(el) => (el as HTMLElement).dataset.blockId,
	)

export const Opening: Story = {
	name: 'While the Draft is opening',
	render: () => <DraftScreen store={memoryDraftStore({ stall: true })} />,
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)

		// Says what it is waiting on, and shows no surface: an empty editor would
		// say the Draft is empty when nobody knows yet.
		await expect(canvas.getByText('Opening the Draft…')).toBeVisible()
		await expect(canvasElement.querySelector('.ProseMirror')).toBeNull()
	},
}

export const Restored: Story = {
	name: 'Reopened where the writer left it',
	render: () => <DraftScreen store={memoryDraftStore({ seed: SEEDED })} />,
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		await waitFor(() => expect(surface(canvasElement)).toBeInTheDocument())

		// Ord order, not the order the rows arrived in.
		await expect(blockIds(canvasElement)).toEqual(['b1', 'b2'])
		await expect(canvas.getByText(/The council voted/)).toBeVisible()
	},
}

export const Writing: Story = {
	name: 'A writer typing',
	render: () => <DraftScreen store={memoryDraftStore()} />,
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		await waitFor(() => expect(surface(canvasElement)).toBeInTheDocument())

		await userEvent.click(surface(canvasElement))
		await userEvent.keyboard('The council voted on Tuesday.')
		await userEvent.keyboard('{Enter}')
		await userEvent.keyboard('Officers put the cost at £2.4m.')

		// Every Block carries its own id, which is what a note anchors to and
		// what the Article Agent stores one row against.
		const ids = blockIds(canvasElement)
		await expect(ids).toHaveLength(2)
		await expect(new Set(ids).size).toBe(2)

		await waitFor(() => expect(canvas.getByText('saved')).toBeVisible(), {
			timeout: 8_000,
		})
	},
}

export const Structure: Story = {
	name: 'The writer places their own structure',
	render: () => <DraftScreen store={memoryDraftStore()} />,
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		await waitFor(() => expect(surface(canvasElement)).toBeInTheDocument())

		await userEvent.click(surface(canvasElement))
		await userEvent.keyboard('What the scheme costs')
		await userEvent.click(canvas.getByRole('button', { name: 'heading' }))

		await expect(canvasElement.querySelector('h2')).toHaveTextContent(
			'What the scheme costs',
		)
		await expect(canvas.getByRole('button', { name: 'heading' })).toHaveAttribute(
			'aria-pressed',
			'true',
		)

		// A section break is a Block of its own, so it takes an id like any other.
		await userEvent.click(canvas.getByRole('button', { name: 'section break' }))
		await expect(canvasElement.querySelector('hr')).toHaveAttribute('data-block-id')
	},
}

export const NotSaved: Story = {
	name: 'A save that did not land',
	render: () => (
		<DraftScreen store={memoryDraftStore({ reject: 'The Article Agent refused it.' })} />
	),
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		await waitFor(() => expect(surface(canvasElement)).toBeInTheDocument())

		await userEvent.click(surface(canvasElement))
		await userEvent.keyboard('Something worth keeping.')

		await waitFor(() => expect(canvas.getByText(/did not save/)).toBeVisible(), {
			timeout: 8_000,
		})

		// A failed write says so and destroys nothing: the prose is still there
		// to copy, and the next save carries it again.
		await expect(canvas.getByText(/Something worth keeping/)).toBeVisible()
		await expect(canvas.getByText('not saved')).toBeVisible()
	},
}

export const UndoKeepsIds: Story = {
	name: 'Undo gives a Block its id back',
	render: () => <DraftScreen store={memoryDraftStore({ seed: SEEDED })} />,
	play: async ({ canvasElement }) => {
		await waitFor(() => expect(surface(canvasElement)).toBeInTheDocument())
		const before = blockIds(canvasElement)

		await userEvent.click(surface(canvasElement))
		await userEvent.keyboard('{Control>}a{/Control}{Backspace}')
		await userEvent.keyboard('{Control>}z{/Control}')

		// Every note anchor in phase 2 rides on this holding.
		await waitFor(() => expect(blockIds(canvasElement)).toEqual(before))
	},
}

export const ClickAnywhere: Story = {
	name: 'Clicking anywhere on an empty Draft',
	render: () => <DraftScreen store={memoryDraftStore()} />,
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		await waitFor(() => expect(surface(canvasElement)).toBeInTheDocument())
		const editable = surface(canvasElement)

		// A drafting surface takes the caret wherever the writer clicks in it, so
		// the whole Panel below the toolbar has to be the editable — the gutter
		// beside the first line and the empty space far under it included.
		const box = editable.getBoundingClientRect()
		const corners = [
			[box.left + 4, box.top + 4],
			[box.right - 4, box.top + 4],
			[box.left + 4, box.bottom - 4],
			[box.right - 4, box.bottom - 4],
		] as const

		for (const [x, y] of corners) {
			await expect(editable.contains(document.elementFromPoint(x, y))).toBe(true)
		}

		// And the editable reaches the foot of the Panel it sits in.
		const panel = canvasElement.querySelector('[data-panel]') as HTMLElement
		await expect(box.bottom).toBeCloseTo(panel.getBoundingClientRect().bottom, 0)

		// Clicking that far-down space writes into the Draft.
		await userEvent.pointer({
			target: editable,
			coords: { clientX: box.left + 8, clientY: box.bottom - 8 },
			keys: '[MouseLeft]',
		})
		await userEvent.keyboard('Clicked low, typed anyway.')
		await expect(canvas.getByText('Clicked low, typed anyway.')).toBeVisible()
	},
}

const accepted = (id: string, blockIds: string[], body: string): Note => ({
	id,
	roundId: 'round-1',
	type: 'repetition',
	anchor: { kind: 'blocks', blockIds },
	body,
	disposition: 'accepted',
	createdAt: 0,
	decidedAt: 1,
})

/** Built once, for the same reason `others` is. */
const withNotes = memoryArticle({
	notes: [
		accepted(
			'n1',
			['b1'],
			'The vote is the lead, so say what changed rather than that it happened.',
		),
		accepted(
			'n2',
			['b2'],
			'Attribute the £2.4m, or say plainly that nobody has published it.',
		),
	],
})

export const MarginNotes: Story = {
	name: 'Accepted Notes beside the prose',
	render: () => (
		<DraftScreen seam={withNotes} store={memoryDraftStore({ seed: SEEDED })} />
	),
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		await waitFor(() => expect(surface(canvasElement)).toBeInTheDocument())

		// Each Note sits against the paragraph it points at, and the paragraph
		// carries the rule that says so.
		await waitFor(() => expect(canvas.getByText(/The vote is the lead/)).toBeVisible())

		const anchored = canvasElement.querySelectorAll('.ProseMirror > .is-anchored')
		await expect(anchored.length).toBe(2)

		// The point of the whole thing: a card sits level with the paragraph it is
		// about. ¶1 is the second row the store holds and the first in the Draft,
		// so this also holds that placement reads document order, not row order.
		const top = (el: Element | null) => el?.getBoundingClientRect().top ?? 0
		const paragraphs = canvasElement.querySelectorAll('.ProseMirror > p')
		const first = canvas.getByText(/The vote is the lead/).closest('article')
		const second = canvas.getByText(/Attribute the £2\.4m/).closest('article')

		await expect(Math.abs(top(first) - top(paragraphs[0]))).toBeLessThan(4)

		// The second is pushed down off its own paragraph only because the first
		// card is taller than the gap between the two paragraphs.
		await expect(top(second)).toBeGreaterThanOrEqual(top(paragraphs[1]) - 4)
		await expect(top(first)).toBeLessThan(top(second))

		// The rule is drawn, never stored: it reaches the writer's eye and not
		// their document — `docs/adr/0003`.
		await expect(
			canvasElement.querySelector('.ProseMirror')?.innerHTML.includes('is-anchored'),
		).toBe(true)
		await expect(JSON.stringify(SEEDED).includes('is-anchored')).toBe(false)
	},
}

/** Built fresh before each story runs, so each run starts from the Draft as it
 * was before the Accept. */
let accepting = { store: memoryDraftStore({ seed: SEEDED }), seam: memoryArticle() }

const freshAccepting = (options: { reject?: string } = {}) => {
	accepting = {
		store: memoryDraftStore({ seed: SEEDED, ...options }),
		seam: memoryArticle(),
	}
}

const MERGE_OID = 'f'.repeat(40)

/** The rows Accepting "End the scheme" writes: its Revision and its merge. */
function endTheSchemeRows() {
	const now = Date.now()
	return {
		revision: {
			seq: 1,
			id: 'rev-end',
			title: 'End the scheme',
			description: null,
			author: 'Priya',
			state: 'accepted' as const,
			base_oid: 'e'.repeat(40),
			head_oid: 'd'.repeat(40),
			merged_oid: MERGE_OID,
			created_at: now,
			updated_at: now,
			submitted_at: now,
			decided_at: now,
			decided_by: 'Priya',
		},
		version: {
			seq: 1,
			oid: MERGE_OID,
			revision_id: null,
			message: 'Accept “End the scheme”',
			author: 'Priya',
			parent_oids: '[]',
			accepted_revision_id: 'rev-end',
			created_at: now,
		},
	}
}

/** What the Article Agent does in Accepting: land the merged Blocks, then
 * record the merge's Version beside its Revision. */
function acceptEndTheScheme() {
	accepting.store.land(MERGE_OID)
	const rows = endTheSchemeRows()
	accepting.seam.sync.revision.insert(rows.revision)
	accepting.seam.sync.version.insert(rows.version)
}

const heardAccept = /the Draft changed/

export const HearsAnAccept: Story = {
	name: 'A Revision Accepted while the Draft is open',
	beforeEach: () => freshAccepting(),
	render: () => <DraftScreen seam={accepting.seam} store={accepting.store} />,
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		await waitFor(() => expect(surface(canvasElement)).toBeInTheDocument())

		// Typing the server has not heard yet, when the Accept lands.
		await userEvent.click(canvas.getByText(/extend the scheme/))
		await userEvent.keyboard(' Owed words.')
		const before = accepting.store.saves.length
		acceptEndTheScheme()

		// The Panel stops taking typing at once, sends what is owed, and says the
		// typing is saved.
		await waitFor(() => expect(canvas.getByText(heardAccept)).toBeVisible())
		await expect(surface(canvasElement)).toHaveAttribute('contenteditable', 'false')
		const notice = await waitFor(() => canvas.getByText(/What you typed here is saved/))
		await expect(notice).toHaveTextContent(/Revision “End the scheme” was Accepted/)
		await expect(accepting.store.saves.length).toBe(before + 1)
		await expect(JSON.stringify(accepting.store.saves.at(-1))).toContain('Owed words.')

		// Then nothing more from this copy reaches the server.
		await new Promise((settle) => setTimeout(settle, 1_200))
		await expect(accepting.store.saves.length).toBe(before + 1)

		await userEvent.click(canvas.getByRole('button', { name: 'read the Draft again' }))
		await waitFor(() => expect(canvas.getByText(/Owed words\./)).toBeVisible())
		await expect(canvas.queryByText(heardAccept)).toBeNull()
		await expect(surface(canvasElement)).toHaveAttribute('contenteditable', 'true')
	},
}

export const HearsAnAcceptWhenSaveFails: Story = {
	name: 'A Revision Accepted while the Draft cannot save',
	beforeEach: () => freshAccepting({ reject: 'The Article is offline.' }),
	render: () => <DraftScreen seam={accepting.seam} store={accepting.store} />,
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		await waitFor(() => expect(surface(canvasElement)).toBeInTheDocument())

		await userEvent.click(canvas.getByText(/extend the scheme/))
		await userEvent.keyboard(' Lost words.')
		acceptEndTheScheme()

		// The last save is tried once more and fails, so the Notice says to copy.
		await waitFor(() =>
			expect(canvas.getByText(heardAccept)).toHaveTextContent(
				/Your last change did not save, so it is not in the Draft/,
			),
		)
	},
}

export const HeldAcceptBeforeRead: Story = {
	name: 'An Accept that landed before the Draft was read',
	beforeEach: () => {
		const rows = endTheSchemeRows()
		accepting = {
			store: memoryDraftStore({ seed: SEEDED, landedOids: [MERGE_OID] }),
			seam: memoryArticle({ versions: [rows.version] }),
		}
	},
	render: () => <DraftScreen seam={accepting.seam} store={accepting.store} />,
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		await waitFor(() => expect(surface(canvasElement)).toBeInTheDocument())

		// The read holds the merge, so the Panel keeps writing.
		await new Promise((settle) => setTimeout(settle, 300))
		await expect(canvas.queryByText(heardAccept)).toBeNull()
		await expect(surface(canvasElement)).toHaveAttribute('contenteditable', 'true')
	},
}

export const MissedAcceptBeforeRead: Story = {
	name: 'An Accept whose row arrived before the Blocks it is not in',
	beforeEach: () => {
		const rows = endTheSchemeRows()
		accepting = {
			store: memoryDraftStore({ seed: SEEDED }),
			seam: memoryArticle({ versions: [rows.version] }),
		}
	},
	render: () => <DraftScreen seam={accepting.seam} store={accepting.store} />,
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		await waitFor(() => expect(surface(canvasElement)).toBeInTheDocument())

		// The read lacks the merge, so the copy on screen is not the Draft.
		await waitFor(() => expect(canvas.getByText(heardAccept)).toBeVisible())
		await expect(surface(canvasElement)).toHaveAttribute('contenteditable', 'false')
	},
}
