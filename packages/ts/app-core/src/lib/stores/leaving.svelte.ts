/**
 * The address someone is about to open outside Slyng. The question is asked at
 * the root of the app, because what the link was on, such as the profile card
 * that opens on hover, may be gone before it is answered.
 */
let href = $state<string | null>(null);

export const getLeaving = () => ({
	get href() {
		return href;
	}
});

export function askBeforeLeaving(to: string): void {
	href = to;
}

export function stopLeaving(): void {
	href = null;
}
