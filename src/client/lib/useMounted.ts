import { useCallback, useEffect, useRef } from 'react'

/**
 * Answers whether the component is still mounted, for work that finishes after
 * an awaited call. A navigation run after the person has left would resolve
 * against wherever they are now.
 */
export function useMounted(): () => boolean {
	const mounted = useRef(false)

	useEffect(() => {
		mounted.current = true
		return () => {
			mounted.current = false
		}
	}, [])

	return useCallback(() => mounted.current, [])
}
