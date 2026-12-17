import { focusManager, QueryClient } from '@tanstack/react-query'

/**
 * One client: the article index (`docs/articles.md`), and the Versions,
 * Drafts and Accept previews the Revision screens read.
 * Refetch-on-focus is left on, because it is what makes an Article opened on
 * the other machine turn up here.
 */
export const queryClient = new QueryClient({
	defaultOptions: { queries: { staleTime: 30_000 } },
})

/**
 * Counts the window coming back into focus as well as the tab becoming
 * visible, because a writer with the Draft in one window and a Revision in
 * another never hides either tab, and the Draft's typing syncs no row.
 */
export function followWindowFocus(): void {
	if (typeof window === 'undefined') return

	focusManager.setEventListener((onFocus) => {
		const listener = () => onFocus()
		window.addEventListener('visibilitychange', listener)
		window.addEventListener('focus', listener)
		return () => {
			window.removeEventListener('visibilitychange', listener)
			window.removeEventListener('focus', listener)
		}
	})
}

followWindowFocus()
