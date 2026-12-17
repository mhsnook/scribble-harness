import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'

import { toggleOnRail } from '../../src/client/lib/rail'
import { toRead } from '../../src/client/revisions/store'
import { REVISION_VIEWS, revisionViewsSearch } from '../../src/client/revisions/views'

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

/** A reader mounted on `key`, whose read lands only when `land` is called. */
function mount(client: QueryClient, key: string[]) {
	let land: (value: string) => void = () => {}
	const observer = new QueryObserver(client, {
		queryKey: key,
		queryFn: () => new Promise<string>((resolve) => (land = resolve)),
		staleTime: 0,
		retry: false,
	})
	const unmount = observer.subscribe(() => {})

	return {
		read: (fromThisMount: boolean) =>
			toRead(observer.getCurrentResult(), 'The Draft did not open.', {
				fromThisMount,
			}),
		land: (value: string) => land(value),
		refetch: () => void observer.refetch(),
		unmount,
	}
}

describe('a read that may have changed since it was cached', () => {
	it('shows Loading on a fresh mount until its own read lands', async () => {
		const client = new QueryClient()
		client.setQueryData(['draft', 'cities'], 'an earlier Draft')

		const reader = mount(client, ['draft', 'cities'])
		expect(reader.read(true)).toEqual({ state: 'reading' })

		reader.land('the Draft now')
		await settle()
		expect(reader.read(true)).toEqual({
			state: 'read',
			value: 'the Draft now',
		})
		reader.unmount()
	})

	it('keeps the last answer on screen while the same mount reads again', async () => {
		const client = new QueryClient()
		const reader = mount(client, ['draft', 'cities'])
		reader.land('the Draft')
		await settle()

		reader.refetch()
		expect(reader.read(true)).toEqual({ state: 'read', value: 'the Draft' })
		reader.unmount()
	})

	it('shows a cached Version at once, because a Version never changes', () => {
		const client = new QueryClient()
		client.setQueryData(['version', 'cities', 'v1'], 'Version 1')

		const reader = mount(client, ['version', 'cities', 'v1'])
		expect(reader.read(false)).toEqual({ state: 'read', value: 'Version 1' })
		reader.unmount()
	})
})

describe('the Revision screen views', () => {
	it('keeps the last view open when a link names it twice', () => {
		expect(toggleOnRail(REVISION_VIEWS, ['redline', 'redline'], 'redline')).toEqual([
			'redline',
			'redline',
		])
	})

	it('closes a view named twice alongside another', () => {
		expect(
			toggleOnRail(REVISION_VIEWS, ['redline', 'redline', 'conversation'], 'redline'),
		).toEqual(['conversation'])
	})

	it('reads a link that names a view twice as naming it once', () => {
		expect(revisionViewsSearch.parse(['redline', 'conversation', 'redline'])).toEqual([
			'redline',
			'conversation',
		])
	})
})
