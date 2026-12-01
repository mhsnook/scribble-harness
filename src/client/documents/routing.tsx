import { z } from 'zod'

import { Screen } from '../components/Frame'
import { Loading } from '../components/Loading'

/** The search params of both document routes. One schema, because `ViewToggle`
 * carries `?page=` from one route to the other. */
export const documentSearchSchema = z.object({
	page: z.coerce.number().int().positive().catch(1).default(1),
})

/** The screen while a document's index row or room is still loading. */
export function OpeningDocument() {
	return (
		<Screen>
			<Loading>Opening the document…</Loading>
		</Screen>
	)
}
