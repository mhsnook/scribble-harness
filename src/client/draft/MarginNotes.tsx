import type { Editor } from '@tiptap/react'

import { cx } from '../lib/cx'
import { useMarginTops } from '../lib/margin'
import type { NoteActions } from '../notes/actions'
import { NoteControls } from '../notes/NoteCard'
import type { AnchoredNote } from '../notes/useMarginNotes'
import { BLOCK_ID_ATTR } from './blocks'

/**
 * Accepted Notes drawn beside the paragraphs they are about — issue #81, and
 * screen 3(d).
 *
 * A Note is placed by measuring its first anchored Block and putting the card
 * at that height. Measuring rather than laying out, because the prose and the
 * margin are two columns of different lengths: three paragraphs can carry one
 * Note, and one paragraph can carry three.
 *
 * Tops are measured from the editor's own box, so this column has to start at
 * the same line the editor does — padding above it would push every card down
 * by that much.
 */

export interface MarginNotesProps {
	notes: readonly AnchoredNote[]
	/** Null until the editor has mounted. Taken whole rather than as its element,
	 * because the re-measure listens to it. */
	editor: Editor | null
	actions: NoteActions
	className?: string
}

export function MarginNotes({ notes, editor, actions, className }: MarginNotesProps) {
	// Typing above a Note moves it; so does the Panel changing width. The
	// editor reports the first even when the surface's own height does not
	// change, which happens when the Draft is short enough to be stretched by
	// `flex-auto`.
	const placed = useMarginTops({
		surface: editor?.view.dom ?? null,
		cards: notes.map((note) => ({ id: note.id, blockIds: note.anchor.blockIds })),
		blockAttr: ID_ATTR,
		updates: editor,
	})

	return (
		<div aria-label="Notes on this paragraph" className={cx('relative', className)}>
			{notes.map((note) => (
				<article
					key={note.id}
					ref={(held) => placed.hold(note.id, held)}
					className={cx(
						'absolute inset-x-0 flex flex-col gap-1.5 rounded-lg border border-accent-edge bg-accent-soft p-2',
						// Until it has been measured it would sit at the top of the
						// column, beside a paragraph it is not about.
						placed.tops.has(note.id) ? 'opacity-100' : 'opacity-0',
					)}
					style={{ top: placed.tops.get(note.id) ?? 0 }}
				>
					<p className="text-12 leading-tight text-ink">{note.body}</p>
					<div className="flex flex-wrap gap-1.5">
						<NoteControls actions={actions} note={note} />
					</div>
				</article>
			))}
		</div>
	)
}

const ID_ATTR = `data-${BLOCK_ID_ATTR}`
