import { validator } from 'hono/validator'
import { z } from 'zod'

/**
 * Request parsing the route files share, on Hono's own `validator`. A failed
 * parse answers 400 with zod's sentence under `error`, which is the shape the
 * client reads a reason from.
 */

/** A JSON body, read with `c.req.valid('json')`. A request with no JSON
 * content type reads as `{}`, so a bodiless POST parses against the schema's
 * defaults rather than failing. */
export const jsonOf = <S extends z.ZodType>(schema: S) =>
	validator('json', (value, c) => {
		const sent = schema.safeParse(value)
		return sent.success
			? (sent.data as z.output<S>)
			: c.json({ error: z.prettifyError(sent.error) }, 400)
	})

/** Path params, read with `c.req.valid('param')`. */
export const paramsOf = <S extends z.ZodType>(schema: S) =>
	validator('param', (value, c) => {
		const sent = schema.safeParse(value)
		return sent.success
			? (sent.data as z.output<S>)
			: c.json({ error: z.prettifyError(sent.error) }, 400)
	})
