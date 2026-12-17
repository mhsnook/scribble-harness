import type { RevisionState } from '../../shared/revision'
import { Chip, type ChipVariant } from '../components/Chip'

/** A Revision's state, in the writer's words. */

const variants: Record<RevisionState, ChipVariant> = {
	drafting: 'outline',
	submitted: 'default',
	accepted: 'default',
	declined: 'muted',
}

const words: Record<RevisionState, string> = {
	drafting: 'being written',
	submitted: 'submitted',
	accepted: 'Accepted',
	declined: 'Declined',
}

export function RevisionStateChip({ state }: { state: RevisionState }) {
	return (
		<Chip dimmed={state === 'declined'} variant={variants[state]}>
			{words[state]}
		</Chip>
	)
}
