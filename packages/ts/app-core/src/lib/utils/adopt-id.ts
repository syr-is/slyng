import { changeOwner } from '../encryption/key-store';

/** What this browser keeps for each person, by the start of its name. */
const KEPT = ['slyng:push:', 'slyng:first-run:', 'slyng:command-uses:'];

/**
 * What this browser keeps under our older ID goes on under the new one. Has to
 * be done before encryption starts under it, and can safely be done again.
 */
export async function adoptId(from: string, to: string): Promise<void> {
	for (const name of KEPT) {
		const value = localStorage.getItem(name + from);
		if (value !== null && localStorage.getItem(name + to) === null) {
			localStorage.setItem(name + to, value);
		}
		localStorage.removeItem(name + from);
	}
	// A browser without a place for keys has none to keep.
	await changeOwner(from, to).catch((err) => console.warn('[encryption]', err));
}
