import logoUrl from '../assets/logo.svg'
import { cx } from '../lib/cx'

/** The app's mark. `index.html` links the same file as the favicon. */
export function Logo({ className }: { className?: string }) {
	return (
		<img
			alt="Scribble Harness"
			className={cx('size-6 shrink-0', className)}
			src={logoUrl}
		/>
	)
}
