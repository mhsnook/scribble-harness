import { z } from 'zod'

import { ENGINES, type ScanEngine } from '../../shared/document'

/**
 * Reads the text off one page image — `docs/documents.md`. Moondream has its
 * own task-shaped API; the others take OpenAI-style chat messages.
 */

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
	ai: Ai,
	engine: ScanEngine,
	image: ArrayBuffer,
	contentType: string,
): Promise<ScanResult> {
	const dataUri = `data:${contentType};base64,${toBase64(image)}`

	return engine === 'moondream' ? moondream(ai, dataUri) : chat(ai, engine, dataUri)
}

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

async function moondream(ai: Ai, image: string): Promise<ScanResult> {
	// Typed as string so the call takes the catalogue-agnostic overload, because
	// the generated `AiModels` does not list Moondream yet.
	const modelId: string = ENGINES.moondream.modelId
	const raw = await ai.run(modelId, {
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

async function chat(ai: Ai, engine: ScanEngine, image: string): Promise<ScanResult> {
	const modelId: string = ENGINES[engine].modelId
	const raw = await ai.run(modelId, {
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
