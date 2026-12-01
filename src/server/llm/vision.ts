import { z } from 'zod'

import type { ScanEngine } from '../../shared/document'
import { gatewayFor } from './model'

/**
 * The model boundary for page scans — `docs/llm.md`. The only place a vision
 * model is named. Labels and prices live in `ENGINES` in `shared/document.ts`,
 * because the client shows them, and the keys here must match its keys.
 *
 * Moondream has its own task-shaped API; the others take chat messages.
 */
const visionModels: Record<ScanEngine, { modelId: string; api: 'moondream' | 'chat' }> = {
	moondream: { modelId: '@cf/moondream/moondream3.1-9B-A2B', api: 'moondream' },
	gemma: { modelId: '@cf/google/gemma-4-26b-a4b-it', api: 'chat' },
	kimi: { modelId: '@cf/moonshotai/kimi-k2.6', api: 'chat' },
}

const instruction = [
	'Transcribe every word of text on this scanned page, exactly as printed.',
	'Follow reading order. When the page has columns, transcribe each column in full before the next.',
	'Keep paragraph breaks as blank lines. Keep headings, footnotes and page numbers.',
	'Do not summarise, translate, correct or describe images. Output only the transcription.',
].join(' ')

export type ScanResult = {
	text: string
	inputTokens: number | null
	outputTokens: number | null
}

/** Long enough for the densest page we expect, and short of Moondream's ceiling
 * of 28,672, so a model that loops cannot run up the bill. */
const maxTokens = 6000

export async function scanImage(
	env: Env,
	engine: ScanEngine,
	image: ArrayBuffer,
	contentType: string,
): Promise<ScanResult> {
	const dataUri = `data:${contentType};base64,${toBase64(image)}`
	const { modelId, api } = visionModels[engine]
	// Typed as string so the call takes the catalogue-agnostic overload, because
	// the generated `AiModels` does not list Moondream yet.
	const run = (inputs: Record<string, unknown>) =>
		env.AI.run(modelId as string, inputs, { gateway: gatewayFor(env) })

	return api === 'moondream' ? moondream(run, dataUri) : chat(run, dataUri)
}

type Run = (inputs: Record<string, unknown>) => Promise<unknown>

/** Encodes in slices, because spreading a whole page image into
 * `String.fromCharCode` overflows the argument limit. */
function toBase64(bytes: ArrayBuffer): string {
	const view = new Uint8Array(bytes)
	let binary = ''
	for (let at = 0; at < view.length; at += 0x8000) {
		binary += String.fromCharCode(...view.subarray(at, at + 0x8000))
	}

	return btoa(binary)
}

const moondreamReply = z.object({
	answer: z.string().nullable(),
	metrics: z.record(z.string(), z.unknown()).nullish(),
})

async function moondream(run: Run, image: string): Promise<ScanResult> {
	const raw = await run({
		task: 'query',
		image,
		question: instruction,
		// The reasoning trace is billed as output and a transcription has nothing
		// to reason about.
		reasoning: false,
		temperature: 0,
		max_tokens: maxTokens,
	})
	const reply = moondreamReply.parse(raw)

	return {
		text: (reply.answer ?? '').trim(),
		inputTokens: tokenCount(reply.metrics, ['input_tokens', 'prompt_tokens']),
		outputTokens: tokenCount(reply.metrics, ['output_tokens', 'completion_tokens']),
	}
}

const chatReply = z.object({
	choices: z
		.array(z.object({ message: z.object({ content: z.string().nullish() }) }))
		.min(1),
	usage: z.object({ prompt_tokens: z.number(), completion_tokens: z.number() }).nullish(),
})

async function chat(run: Run, image: string): Promise<ScanResult> {
	const raw = await run({
		messages: [
			{
				role: 'user',
				content: [
					{ type: 'text', text: instruction },
					{ type: 'image_url', image_url: { url: image } },
				],
			},
		],
		temperature: 0,
		max_tokens: maxTokens,
	})
	const reply = chatReply.parse(raw)

	return {
		text: (reply.choices[0].message.content ?? '').trim(),
		inputTokens: reply.usage?.prompt_tokens ?? null,
		outputTokens: reply.usage?.completion_tokens ?? null,
	}
}

/** Moondream's docs name a `metrics` object without its fields, so this takes the
 * first numeric key it recognises and reports null for none. */
function tokenCount(
	metrics: Record<string, unknown> | null | undefined,
	keys: readonly string[],
): number | null {
	for (const key of keys) {
		const value = metrics?.[key]
		if (typeof value === 'number') return Math.round(value)
	}

	return null
}
