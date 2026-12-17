import type { ReactNode } from 'react'

import { type BlockJson, blockLines } from '../../shared/draft'
import type { WordRun } from '../../shared/version'
import { cx } from '../lib/cx'
import { keptShare, splitLines } from './lines'

/**
 * A Block drawn read-only from its editor JSON, in the Draft's own typography
 * when it sits inside `.prose-draft`. A small renderer rather than a read-only
 * editor, because a Redline draws word runs inside a Block's shape, and those
 * are not a document the editor's schema could hold.
 *
 * It knows the nodes and marks `StarterKit` makes. A node it does not know is
 * drawn as the text it holds, so nothing the writer wrote goes missing.
 */

type Node = {
	type: string
	text?: string
	attrs?: Record<string, unknown>
	marks?: { type: string; attrs?: Record<string, unknown> }[]
	content?: Node[]
}

function inner(node: Node): ReactNode {
	return (node.content ?? []).map((child, index) => (
		// Index keys are safe, because a read-only Block never reorders its children.
		// eslint-disable-next-line react/no-array-index-key
		<NodeView key={index} node={child} />
	))
}

function marked(text: string, marks: Node['marks']): ReactNode {
	return (marks ?? []).reduce<ReactNode>((held, mark) => {
		switch (mark.type) {
			case 'bold':
				return <strong>{held}</strong>
			case 'italic':
				return <em>{held}</em>
			case 'underline':
				return <u>{held}</u>
			case 'strike':
				return <s>{held}</s>
			case 'code':
				return <code>{held}</code>
			case 'link': {
				const href = mark.attrs?.href
				return typeof href === 'string' ? (
					<a href={href} rel="noreferrer" target="_blank">
						{held}
					</a>
				) : (
					held
				)
			}
			default:
				return held
		}
	}, text)
}

function headingLevel(node: Node): 2 | 3 | 4 {
	const level = Number(node.attrs?.level)

	return level <= 2 ? 2 : level === 3 ? 3 : 4
}

function NodeView({ node }: { node: Node }) {
	switch (node.type) {
		case 'text':
			return marked(node.text ?? '', node.marks)
		case 'hardBreak':
			return <br />
		case 'paragraph':
			return <p>{inner(node)}</p>
		case 'heading': {
			const Tag = `h${headingLevel(node)}` as const
			return <Tag>{inner(node)}</Tag>
		}
		case 'bulletList':
			return <ul>{inner(node)}</ul>
		case 'orderedList': {
			const start = Number(node.attrs?.start ?? 1)
			return <ol start={Number.isFinite(start) ? start : 1}>{inner(node)}</ol>
		}
		case 'listItem':
			return <li>{inner(node)}</li>
		case 'blockquote':
			return <blockquote>{inner(node)}</blockquote>
		case 'codeBlock':
			return (
				<pre>
					<code>{inner(node)}</code>
				</pre>
			)
		case 'horizontalRule':
			return <hr />
		default:
			return node.content === undefined ? null : <p>{inner(node)}</p>
	}
}

export function BlockView({ json }: { json: BlockJson }) {
	return <NodeView node={json as Node} />
}

/** One word run. Added and removed words are told apart by the underline and
 * the strikethrough as well as by colour, and a screen reader hears which. */
export function Run({ run }: { run: WordRun }) {
	if (run.kind === 'same') return <>{run.text}</>

	const Tag = run.kind === 'added' ? 'ins' : 'del'
	// The spaces at either end stay outside the mark, so that a run which starts
	// with a space does not draw a lone highlighted sliver where a line wraps. A
	// run of spaces alone keeps its mark, so that a removed space still shows.
	const edges = /^(\s*)(\S[\s\S]*?)(\s*)$/.exec(run.text)
	const [, lead, words, trail] = edges ?? ['', '', run.text, '']

	return (
		<>
			{lead}
			<Tag
				className={cx(
					'rounded-[2px] px-px',
					run.kind === 'added'
						? 'bg-sage text-ink underline decoration-green decoration-2 underline-offset-[3px]'
						: 'bg-hush text-muted line-through decoration-muted',
				)}
			>
				<span className="sr-only">
					{run.kind === 'added' ? '[added] ' : '[removed] '}
				</span>
				{words}
			</Tag>
			{trail}
		</>
	)
}

function Line({ runs }: { runs: WordRun[] }) {
	return runs.map((run, index) => (
		// eslint-disable-next-line react/no-array-index-key
		<Run key={index} run={run} />
	))
}

/** Below this share of kept letters a changed Block is drawn as the old Block
 * struck through and then the new one, because word-by-word runs through a
 * rewritten sentence alternate too often to read. */
const REWRITTEN_BELOW = 0.4

function wholeLines(before: BlockJson, after: BlockJson): WordRun[][] {
	return [
		...blockLines(before).map((text): WordRun[] => [{ kind: 'removed', text }]),
		...blockLines(after).map((text): WordRun[] => [{ kind: 'added', text }]),
	]
}

/**
 * A changed Block's words, drawn in the shape of the Block as it is now: a
 * heading stays a heading and a list keeps one item per line. The marks inside
 * a changed Block are not drawn, because the runs are compared as plain text.
 */
export function ChangedBlockView({
	before,
	after,
	runs,
}: {
	before: BlockJson
	after: BlockJson
	runs: readonly WordRun[]
}) {
	const lines = (
		keptShare(runs) < REWRITTEN_BELOW ? wholeLines(before, after) : splitLines(runs)
	).filter((line) => line.length > 0)
	const node = after as Node
	const drawn = lines.map((line, index) => (
		// eslint-disable-next-line react/no-array-index-key
		<Line key={index} runs={line} />
	))

	switch (node.type) {
		case 'heading': {
			const Tag = `h${headingLevel(node)}` as const
			return (
				<Tag>
					{drawn.map((line, index) => (
						// eslint-disable-next-line react/no-array-index-key
						<span className="block" key={index}>
							{line}
						</span>
					))}
				</Tag>
			)
		}
		case 'bulletList':
		case 'orderedList': {
			const Tag = node.type === 'bulletList' ? 'ul' : 'ol'
			return (
				<Tag>
					{drawn.map((line, index) => (
						// eslint-disable-next-line react/no-array-index-key
						<li key={index}>{line}</li>
					))}
				</Tag>
			)
		}
		case 'blockquote':
			return (
				<blockquote>
					{drawn.map((line, index) => (
						// eslint-disable-next-line react/no-array-index-key
						<p key={index}>{line}</p>
					))}
				</blockquote>
			)
		default:
			return (
				<>
					{drawn.map((line, index) => (
						// eslint-disable-next-line react/no-array-index-key
						<p key={index}>{line}</p>
					))}
				</>
			)
	}
}
