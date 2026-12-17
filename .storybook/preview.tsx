import type { Decorator, Preview } from '@storybook/react-vite'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
	RouterProvider,
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
} from '@tanstack/react-router'
import { useMemo, useState } from 'react'

import { followWindowFocus } from '../src/client/lib/queryClient'

import '../src/client/styles/theme.css'

followWindowFocus()

/**
 * A `Link` outside a router throws, and the Articles screens are made of them.
 * The routes below are the app's paths with nothing behind them: a story is a
 * still frame, so a link renders and goes nowhere.
 */
const withRouter: Decorator = (Story) => {
	const router = useMemo(() => {
		const root = createRootRoute({ component: Story })
		const paths = [
			'/',
			'/board',
			'/a/$articleId',
			'/a/$articleId/revisions',
			'/a/$articleId/revisions/$revisionId',
		].map((path) =>
			createRoute({ getParentRoute: () => root, path, component: () => null }),
		)

		return createRouter({
			routeTree: root.addChildren(paths),
			history: createMemoryHistory({ initialEntries: ['/'] }),
		})
	}, [Story])

	return <RouterProvider router={router} />
}

/**
 * A fresh query cache per story, so no story reads what another left behind,
 * and a failed read shows its sentence at once rather than after retries.
 */
const withQueries: Decorator = (Story) => {
	const [client] = useState(
		() => new QueryClient({ defaultOptions: { queries: { retry: false } } }),
	)

	return (
		<QueryClientProvider client={client}>
			<Story />
		</QueryClientProvider>
	)
}

/**
 * The target screen — docs/ui.md. Every story is drawn and measured here, so
 * `lg:` utilities are the ones under test.
 *
 * It has to be a Storybook viewport rather than `browser.viewport` in
 * vitest.config.ts: `@storybook/addon-vitest` resizes the page before each
 * story, so whatever Vitest was configured with is overwritten by the addon's
 * own 1200×900 default. Naming one here is what makes the two agree.
 */
export const TARGET_SCREEN_WIDTH = 1298

const targetScreen = {
	name: 'Target screen',
	styles: { width: `${TARGET_SCREEN_WIDTH}px`, height: '1024px' },
	type: 'desktop' as const,
}

const preview: Preview = {
	decorators: [withRouter, withQueries],
	parameters: {
		layout: 'centered',
		controls: { expanded: true },
		viewport: { options: { target: targetScreen } },
		backgrounds: {
			options: {
				paper: { name: 'Paper', value: '#fbecdb' },
				surface: { name: 'Surface', value: '#fbf9f5' },
			},
		},
		options: {
			storySort: {
				order: [
					'Foundations',
					['Accent', 'Colour', 'Type'],
					'Primitives',
					'Screens',
					[
						'1 Global',
						'2 Plan an article',
						'3 Drafting',
						'4 Reviews',
						'5 Finish and submit',
						'6 Archive and showcase',
						'7 Versions and Revisions',
					],
				],
			},
		},
	},
	initialGlobals: {
		backgrounds: { value: 'paper' },
		viewport: { value: 'target' },
	},
	tags: ['autodocs'],
}

export default preview
