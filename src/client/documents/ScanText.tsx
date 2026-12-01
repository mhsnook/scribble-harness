import { type DocumentScan, ENGINES } from '../../shared/document'
import { Notice } from '../components/Notice'

/** A scan's text as both readers show it, or why it has none. */
export function ScanText({ scan }: { scan: DocumentScan }) {
	if (scan.text === '') return <EmptyScan scan={scan} />

	return (
		<p className="font-serif text-15 leading-relaxed whitespace-pre-wrap text-ink">
			{scan.text}
		</p>
	)
}

/** Says why a scan came back with no text, from what the model reported. */
function EmptyScan({ scan }: { scan: DocumentScan }) {
	const outOfRoom = scan.finishReason === 'length'

	return (
		<Notice>
			{outOfRoom
				? `${ENGINES[scan.engine].label} ran out of room before it wrote any text, after ${(scan.outputTokens ?? 0).toLocaleString('en-GB')} tokens. Scan again, or try another model.`
				: `${ENGINES[scan.engine].label} found no text on this page. If the page has text, a sharper or larger image may help, or another model may read it.`}
		</Notice>
	)
}
