/**
 * The client's one fetch wrapper for the app's own JSON routes. Each route
 * answers a failure as `{ error }`, and this throws that sentence, so a screen
 * can show it as is.
 */

export type SendOptions = {
	method?: string
	/** Sent as JSON. */
	json?: unknown
	/** Sent as is, with `type` as its Content-Type. */
	body?: Blob
	type?: string
}

export async function send(url: string, options: SendOptions = {}): Promise<unknown> {
	const { method = 'GET', json, body, type } = options
	const init: RequestInit = { method }
	if (json !== undefined) {
		init.body = JSON.stringify(json)
		init.headers = { 'Content-Type': 'application/json' }
	} else if (body !== undefined) {
		init.body = body
		init.headers = { 'Content-Type': type ?? body.type }
	}

	const response = await fetch(url, init)
	if (!response.ok) throw new Error(await routeReason(response))

	// Returns null early for a 204, because `json()` throws on an empty body.
	if (response.status === 204) return null

	return response.json()
}

/** Reads the route's own sentence, or falls back to the status when there is
 * none, because an Access redirect answers HTML and `json()` throws parsing
 * it. */
async function routeReason(response: Response): Promise<string> {
	try {
		const body: unknown = await response.json()
		if (typeof body === 'object' && body !== null && 'error' in body) {
			return String(body.error)
		}
	} catch {
		/* Not JSON. */
	}

	return `The server answered ${response.status}.`
}
