import { cx } from '../lib/cx'
import { pageImageUrl } from './api'

/** A page's stored image, framed the way both readers show it. */
export function PagePicture({
	documentId,
	pageKey,
	place,
	className,
}: {
	documentId: string
	pageKey: number
	place: number
	className?: string
}) {
	return (
		<img
			alt={`Page ${place} as scanned`}
			className={cx('mx-auto border border-rule bg-surface shadow-frame', className)}
			src={pageImageUrl(documentId, pageKey)}
		/>
	)
}
