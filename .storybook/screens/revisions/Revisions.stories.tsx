import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'

import {
	forgetAuthorName,
	setAuthorName,
} from '../../../src/client/revisions/useAuthorName'
import { memoryRevisions } from '../../mock/revisions'
import { seededRevisions } from '../../mock/revisions-content'
import {
	RedlineFoldsScreen,
	RevisionAcceptedScreen,
	RevisionConflictsScreen,
	RevisionDeclinedScreen,
	RevisionDraftingScreen,
	RevisionLeftScreen,
	RevisionRefusedScreen,
	RevisionSharedScreen,
	RevisionSubmittedScreen,
} from './RevisionScreens'
import {
	RevisionsScreenEmpty,
	RevisionsScreenLoading,
	RevisionsScreenPopulated,
	VersionOpenScreen,
	VersionsComparedScreen,
} from './RevisionsListScreens'

const meta = {
	title: 'Screens/7 Versions and Revisions',
	parameters: { layout: 'fullscreen' },
	// Every story writes as Tomás unless it says otherwise, because the name is
	// kept in the browser and would leak from one story into the next.
	beforeEach: () => {
		setAuthorName('Tomás')
	},
} satisfies Meta

export default meta
type Story = StoryObj<typeof meta>

const timeout = { timeout: 3_000 }

export const A_Revisions: Story = {
	name: '7(a) Versions and Revisions',
	render: () => <RevisionsScreenPopulated />,
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)

		// The Revisions waiting on the Team come first, and the decided ones fold.
		const groups = canvas
			.getAllByRole('region')
			.map((region) => region.getAttribute('aria-label'))
		expect(groups.indexOf('Waiting on the Team')).toBeLessThan(
			groups.indexOf('Being written'),
		)
		await expect(canvas.queryByText('Cut the closing question')).toBeNull()

		await userEvent.click(
			canvas.getByRole('button', { name: /Accepted and Declined · 2/ }),
		)
		await expect(canvas.getByText('Cut the closing question')).toBeVisible()

		// A Version is shown by its number in its line, newest first.
		const versions = within(canvas.getByRole('list', { name: 'Versions' }))
		const first = versions.getAllByRole('listitem')[0]
		await expect(first).toHaveTextContent('Version 3')

		// The Draft has changed since Version 3, and saving a Version says so no more.
		await waitFor(
			() => expect(canvas.getByText(/changed since Version 3/)).toBeVisible(),
			timeout,
		)
		await userEvent.type(
			canvas.getByRole('textbox', { name: 'What changed in this Version' }),
			'Retitle the opening',
		)
		await userEvent.click(canvas.getByRole('button', { name: 'save a Version' }))
		await waitFor(
			() => expect(versions.getAllByRole('listitem')[0]).toHaveTextContent('Version 4'),
			timeout,
		)
		await waitFor(
			() => expect(canvas.getByText(/the same as Version 4/)).toBeVisible(),
			timeout,
		)
	},
}

export const B_Empty: Story = {
	name: '7(b) Nothing saved yet',
	render: () => <RevisionsScreenEmpty />,
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)

		await expect(canvas.getByText(/No Versions yet/)).toBeVisible()
		await expect(canvas.getByText(/No Revisions yet/)).toBeVisible()

		// Starting a Revision saves the Version it needs first.
		await userEvent.click(canvas.getByRole('button', { name: 'start a Revision' }))
		await userEvent.type(
			canvas.getByRole('textbox', { name: /Title/ }),
			'Shorten the opening',
		)
		await userEvent.click(canvas.getByRole('button', { name: 'start' }))

		await waitFor(
			() => expect(canvas.getByText('Shorten the opening')).toBeVisible(),
			timeout,
		)
		await expect(canvas.getByText(/Saved before starting/)).toBeVisible()
	},
}

export const C_Loading: Story = {
	name: '7(c) Opening',
	render: () => <RevisionsScreenLoading />,
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)

		await expect(canvas.getAllByText('Opening the Versions').length).toBeGreaterThan(0)
		await expect(canvas.getAllByText('Opening the Revisions').length).toBeGreaterThan(0)
	},
}

export const D_VersionOpen: Story = {
	name: '7(d) A Version, read-only',
	render: () => <VersionOpenScreen />,
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)

		await waitFor(
			() => expect(canvas.getByText('Version 3 · read-only')).toBeVisible(),
			timeout,
		)
		// The blockquote, and the Reference it quotes.
		await waitFor(
			() =>
				expect(canvas.getAllByText(/We did not decide to stop building/)).toHaveLength(2),
			timeout,
		)
	},
}

export const D2_AnotherVersion: Story = {
	name: '7(d2) Opening another Version after one is read',
	render: () => <VersionOpenScreen />,
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		await waitFor(
			() =>
				expect(canvas.getAllByText(/We did not decide to stop building/)).toHaveLength(2),
			timeout,
		)

		// Version 1 is another Version, so Version 3's prose is never shown under
		// its name while it is read.
		await userEvent.click(canvas.getByRole('button', { name: /^Version 1 / }))
		const opened = within(canvas.getByRole('article', { name: 'Version 1' }))
		await expect(opened.getByText('Opening the Version…')).toBeVisible()
		await expect(opened.queryByText(/We did not decide to stop building/)).toBeNull()
		await waitFor(
			() => expect(opened.queryByText('Opening the Version…')).toBeNull(),
			timeout,
		)
	},
}

export const E_VersionsCompared: Story = {
	name: '7(e) Two Versions compared',
	render: () => <VersionsComparedScreen />,
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)

		await waitFor(
			() =>
				expect(
					canvas.getByText('What Version 3 changes against Version 1'),
				).toBeVisible(),
			timeout,
		)
		await waitFor(
			() => expect(canvas.getAllByText('added').length).toBeGreaterThan(0),
			timeout,
		)
	},
}

export const F_Drafting: Story = {
	name: '7(f) A Revision being written',
	render: () => <RevisionDraftingScreen />,
	beforeEach: () => {
		setAuthorName('Priya')
	},
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)

		// Writing happens in the Draft Panel's own editor, over the Revision's copy.
		await waitFor(
			() => expect(canvas.getByText(/official series says/)).toBeVisible(),
			timeout,
		)

		// Submit sits once, in the ruling box, while the conversation is open.
		expect(
			canvas.queryByRole('button', { name: 'submit for the Team to read' }),
		).toBeNull()

		// Submit waits while a change typed in the Revision is still owed, so the
		// last words are in what the Team reads.
		await userEvent.click(canvas.getByText(/official series says/))
		await userEvent.keyboard(' More.')
		const submit = canvas.getByRole('button', { name: 'submit' })
		await expect(submit).toBeDisabled()
		await expect(
			canvas.getAllByText('Waiting for your last change to save.').length,
		).toBeGreaterThan(0)
		await waitFor(() => expect(submit).toBeEnabled(), { timeout: 5_000 })

		// Submitting moves it to the Team, and writing gives way to the Redline.
		await userEvent.click(submit)
		await waitFor(
			() => expect(canvas.getByText('submitted', { exact: true })).toBeVisible(),
			timeout,
		)
		await expect(canvas.getByRole('heading', { name: 'Redline' })).toBeVisible()
		await expect(canvas.queryByRole('heading', { name: 'Writing' })).toBeNull()
	},
}

export const G_Submitted: Story = {
	name: '7(g) Submitted, with Comments and a Source request',
	render: () => <RevisionSubmittedScreen />,
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		const margin = within(
			await waitFor(
				() => canvas.getByRole('region', { name: 'Comments beside the paragraphs' }),
				timeout,
			),
		)

		// Accepting waits on the open Source request, and the button says so.
		await waitFor(
			() => expect(canvas.getByRole('button', { name: 'Accept' })).toBeDisabled(),
			timeout,
		)
		await expect(canvas.getByText(/A Source request from Tomás is open/)).toBeVisible()

		// The author answers it with a Reference from the Plan.
		const request = margin.getByRole('article', { name: 'Source request from Tomás' })
		await userEvent.click(
			within(request).getByRole('button', { name: 'answer with a Reference' }),
		)
		const lending = within(request)
			.getByText('Construction lending when permits run late')
			.closest('article') as HTMLElement
		await userEvent.click(
			within(lending).getByRole('button', { name: 'answer with this' }),
		)

		await waitFor(
			() =>
				expect(canvas.getByText('Nothing stops Accepting this Revision.')).toBeVisible(),
			timeout,
		)
		await expect(canvas.getByRole('button', { name: 'Accept' })).toBeEnabled()
	},
}

export const H_Conflicts: Story = {
	name: '7(h) Conflicts, and a side picked for each',
	render: () => <RevisionConflictsScreen />,
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)

		const conflicts = await waitFor(() => {
			const found = canvas.getAllByRole('group', { name: /Conflict at/ })
			expect(found).toHaveLength(2)
			return found
		}, timeout)
		await expect(canvas.getByRole('button', { name: 'Accept' })).toBeDisabled()
		await expect(
			canvas.getByText(/Accepting saves a Version of the Draft first/),
		).toBeVisible()

		await userEvent.click(
			within(conflicts[0]).getByRole('button', { name: /keep the Draft/ }),
		)
		await userEvent.click(
			within(conflicts[1]).getByRole('button', { name: /keep this Revision/ }),
		)
		await waitFor(() =>
			expect(canvas.getByRole('button', { name: 'Accept' })).toBeEnabled(),
		)

		await userEvent.click(canvas.getByRole('button', { name: 'Accept' }))
		await waitFor(
			() => expect(canvas.getByText(/Accepted by Tomás/)).toBeVisible(),
			timeout,
		)
		await expect(canvas.getByText(/Accepting wrote Version 5 of the Draft/)).toBeVisible()
	},
}

export const I_Accepted: Story = {
	name: '7(i) Accepted',
	render: () => <RevisionAcceptedScreen />,
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)

		await expect(canvas.getByText(/Accepted by Priya/)).toBeVisible()

		// Writing is not offered quietly: opening it says why.
		await userEvent.click(canvas.getByRole('button', { name: 'writing' }))
		await expect(
			canvas.getAllByText(/is Accepted, which is final/).length,
		).toBeGreaterThan(0)
		// The whole-Revision composer gives way to the sentence, rather than
		// sitting there disabled.
		await expect(
			canvas.queryByRole('textbox', { name: 'Comment on the whole Revision' }),
		).toBeNull()
	},
}

export const J_Declined: Story = {
	name: '7(j) Declined',
	render: () => <RevisionDeclinedScreen />,
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)

		await expect(canvas.getByText(/Declined by Tomás/)).toBeVisible()
		await expect(canvas.getByText(/I’d keep it/)).toBeVisible()

		await userEvent.click(canvas.getByRole('button', { name: 'restore' }))
		await waitFor(() => expect(canvas.getByText(/Being written/)).toBeVisible(), timeout)
	},
}

export const K_Folds: Story = {
	name: '7(k) The Redline folds what did not change',
	render: () => <RedlineFoldsScreen />,
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)

		const fold = await waitFor(
			() => canvas.getByRole('button', { name: /9 unchanged paragraphs/ }),
			timeout,
		)
		await expect(canvas.queryByText(/carry the cost of a year in review/)).toBeNull()

		await userEvent.click(fold)
		await expect(canvas.getByText(/carry the cost of a year in review/)).toBeVisible()
	},
}

export const L_NamePrompt: Story = {
	name: '7(l) Asked for a name, once',
	render: () => <RevisionSubmittedScreen />,
	beforeEach: () => {
		forgetAuthorName()
	},
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)

		await userEvent.type(
			canvas.getByRole('textbox', { name: 'Comment on the whole Revision' }),
			'The heritage line can go.',
		)
		await userEvent.click(canvas.getByRole('button', { name: 'comment' }))

		// The write waits in place for a name, then carries on.
		const prompt = within(canvas.getByRole('form', { name: 'Your name' }))
		await userEvent.type(prompt.getByRole('textbox', { name: 'Your name' }), 'Sam')
		await userEvent.click(prompt.getByRole('button', { name: 'carry on' }))

		await waitFor(
			() => expect(canvas.getByText('The heritage line can go.')).toBeVisible(),
			timeout,
		)
		await expect(canvas.getByText(/writing as/)).toBeVisible()
	},
}

export const M_Refused: Story = {
	name: '7(m) A Comment the Article refused',
	render: () => <RevisionRefusedScreen />,
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)

		const field = canvas.getByRole('textbox', { name: 'Comment on the whole Revision' })
		await userEvent.type(field, 'One more thing.')
		await userEvent.click(canvas.getByRole('button', { name: 'comment' }))

		// The failure lands beside the composer, and what was typed stays.
		await waitFor(
			() =>
				expect(
					canvas.getByText(/The Comment was not sent. The Article is offline/),
				).toBeVisible(),
			timeout,
		)
		await expect(field).toHaveValue('One more thing.')
	},
}

/** Built fresh before each story that uses it, so a play can write as another
 * person would while the screen is open. */
let shared = memoryRevisions(seededRevisions())

export const N_StalePreview: Story = {
	name: '7(n) The Draft moved since the ruling box read it',
	beforeEach: async () => {
		shared = memoryRevisions(seededRevisions())
		await shared.rpc.answerSourceRequest('c-premium', {
			referenceId: 'ref-lending',
			author: 'Priya',
		})
	},
	render: () => <RevisionSharedScreen memory={shared} revisionId="rev-figures" />,
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		await waitFor(
			() =>
				expect(canvas.getByText('Nothing stops Accepting this Revision.')).toBeVisible(),
			timeout,
		)

		// The writer changes, in the Draft, a paragraph this Revision changed too.
		const figures = shared.getState().draft.find((row) => row.id === 'b-figures')
		if (figures === undefined) throw new Error('The seed has no b-figures.')
		await shared.draft.saveBlocks({
			blocks: [
				{
					...figures,
					json: {
						type: 'paragraph',
						content: [
							{
								type: 'text',
								text: 'The median wait went from nine months to two years.',
							},
						],
					},
				},
			],
			removed: [],
		})

		// Accepting is refused, and the ruling box reads again, so the Conflict
		// it was refused for has a card to pick on.
		await userEvent.click(canvas.getByRole('button', { name: 'Accept' }))
		await waitFor(
			() => expect(canvas.getAllByRole('group', { name: /Conflict at/ })).toHaveLength(1),
			timeout,
		)

		// The read again keeps the ruling box mounted, so the failure stays to read,
		// and coming back to the window keeps it too.
		await expect(canvas.getByText(/The Revision was not Accepted\./)).toBeVisible()
		window.dispatchEvent(new Event('focus'))
		await new Promise((settle) => setTimeout(settle, 300))
		await expect(canvas.getByText(/The Revision was not Accepted\./)).toBeVisible()
		await expect(canvas.queryByText(/Checking what Accepting would do/)).toBeNull()

		// Clicking Accept scrolled the conversation to bring the button into view.
		// Back at the top, the layout check scrolls each Panel from where a reader
		// opening the screen would find it.
		for (const scroller of canvasElement.querySelectorAll('[data-scroller]')) {
			scroller.scrollTop = 0
		}
	},
}

export const O_Shared: Story = {
	name: '7(o) A thread reopened by someone else, and a title left by clicking away',
	beforeEach: () => {
		shared = memoryRevisions(seededRevisions())
	},
	render: () => <RevisionSharedScreen memory={shared} revisionId="rev-figures" />,
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		const margin = within(
			await waitFor(
				() => canvas.getByRole('region', { name: 'Comments beside the paragraphs' }),
				timeout,
			),
		)

		// Resolved threads fold to one line, and unfold when someone reopens them.
		await waitFor(
			() => expect(margin.getByText(/Heritage consultation only/)).toBeVisible(),
			timeout,
		)
		await expect(margin.queryByRole('article', { name: 'Comment from Sam' })).toBeNull()
		await shared.rpc.reopenComment('c-heritage')
		await waitFor(
			() =>
				expect(margin.getByRole('article', { name: 'Comment from Sam' })).toBeVisible(),
			timeout,
		)

		// A title typed and left is saved, not only shown.
		const title = canvas.getByRole('textbox', { name: 'Revision title' })
		await userEvent.clear(title)
		await userEvent.type(title, 'Ground the figures')
		await userEvent.click(canvas.getByRole('heading', { name: 'Conversation' }))
		await waitFor(
			() =>
				expect(
					shared.getState().revisions.find((one) => one.id === 'rev-figures')?.title,
				).toBe('Ground the figures'),
			timeout,
		)
	},
}

export const P_Orphaned: Story = {
	name: '7(p) A Comment whose paragraph is gone',
	beforeEach: async () => {
		shared = memoryRevisions(seededRevisions())
		await shared.rpc.addComment('rev-figures', {
			type: 'comment',
			anchor: { kind: 'blocks', blockIds: ['b-cut-long-ago'] },
			body: 'This paragraph reads like a press release.',
			author: 'Sam',
		})
	},
	render: () => <RevisionSharedScreen memory={shared} revisionId="rev-figures" />,
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		const margin = within(
			await waitFor(
				() => canvas.getByRole('region', { name: 'Comments beside the paragraphs' }),
				timeout,
			),
		)

		// The margin draws no card for it, and the conversation says where it was.
		await waitFor(
			() => expect(canvas.getByText(/reads like a press release/)).toBeVisible(),
			timeout,
		)
		await expect(margin.queryByText(/reads like a press release/)).toBeNull()
		await expect(canvas.getByText(/a paragraph that is gone/)).toBeVisible()
	},
}

export const Q_WithdrawAsAnother: Story = {
	name: '7(q) Only the person who asked withdraws a Source request',
	render: () => <RevisionSubmittedScreen />,
	beforeEach: () => {
		forgetAuthorName()
	},
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		const margin = within(
			await waitFor(
				() => canvas.getByRole('region', { name: 'Comments beside the paragraphs' }),
				timeout,
			),
		)
		const request = within(
			margin.getByRole('article', { name: 'Source request from Tomás' }),
		)
		await userEvent.click(request.getByRole('button', { name: 'withdraw' }))

		// The name typed is not the asker's, so nothing is sent and the sentence
		// says who may.
		const prompt = within(canvas.getByRole('form', { name: 'Your name' }))
		await userEvent.type(prompt.getByRole('textbox', { name: 'Your name' }), 'Priya')
		await userEvent.click(prompt.getByRole('button', { name: 'carry on' }))
		await waitFor(
			() =>
				expect(request.getByText(/Only Tomás, who asked it, may withdraw/)).toBeVisible(),
			timeout,
		)
		await expect(
			margin.getByRole('article', { name: 'Source request from Tomás' }),
		).toBeVisible()
	},
}

export const R_ComingBack: Story = {
	name: '7(r) Coming back to the window keeps a Comment half typed',
	render: () => <RevisionSubmittedScreen />,
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		await waitFor(
			() =>
				expect(canvas.getByRole('region', { name: 'Comments beside the paragraphs' })),
			timeout,
		)
		await userEvent.click(canvas.getByRole('button', { name: 'what Accepting would do' }))
		const gutter = await waitFor(
			() => canvas.getAllByRole('button', { name: /^Comment on ¶/ })[0],
			timeout,
		)
		await userEvent.click(gutter)
		const box = canvas.getByPlaceholderText('Comment')
		await userEvent.type(box, 'Half a thought')

		// The Draft and the preview are read again on focus, and the Redline they
		// draw stays mounted while they are.
		window.dispatchEvent(new Event('focus'))
		await new Promise((settle) => setTimeout(settle, 300))
		await expect(canvas.queryByText(/Opening the Draft/)).toBeNull()
		await expect(canvas.getByPlaceholderText('Comment')).toHaveValue('Half a thought')
	},
}

const viewsHeard = fn()

export const S_LeftDuringSubmit: Story = {
	name: '7(s) Leaving while a submit is on its way',
	beforeEach: () => {
		viewsHeard.mockClear()
	},
	render: () => <RevisionLeftScreen onViews={viewsHeard} />,
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		const submit = await waitFor(
			() => canvas.getByRole('button', { name: 'submit' }),
			timeout,
		)
		await waitFor(() => expect(submit).toBeEnabled(), timeout)
		await userEvent.click(submit)
		await userEvent.click(canvas.getByRole('button', { name: 'leave' }))

		// The submit lands after the screen has gone, and sends nobody anywhere.
		await new Promise((settle) => setTimeout(settle, 1_200))
		await expect(viewsHeard).not.toHaveBeenCalled()
	},
}
