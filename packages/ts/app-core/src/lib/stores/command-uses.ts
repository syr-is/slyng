/** How often somebody used each command, counted on this device only. */

import type { CommandEntry } from './interactions.svelte';

/** The ones not used for longest are forgotten first. */
const KEPT = 200;

const place = (person: string) => `slyng:command-uses:${person}`;
/** Bots set their commands again when they start, so an id wouldn't last. */
const nameOf = (entry: CommandEntry) => `${entry.bot_did} ${entry.name}`;

/** From the one used longest ago to the latest. */
function read(person: string): Map<string, number> {
	try {
		const kept: unknown = JSON.parse(localStorage.getItem(place(person)) ?? '[]');
		if (!Array.isArray(kept)) return new Map();
		return new Map(
			kept.filter(
				(pair): pair is [string, number] =>
					Array.isArray(pair) && typeof pair[0] === 'string' && typeof pair[1] === 'number'
			)
		);
	} catch {
		return new Map();
	}
}

export function countUse(person: string, entry: CommandEntry): void {
	const uses = read(person);
	const name = nameOf(entry);
	const count = (uses.get(name) ?? 0) + 1;
	uses.delete(name);
	uses.set(name, count);
	try {
		localStorage.setItem(place(person), JSON.stringify([...uses].slice(-KEPT)));
	} catch {
		// No room, or storage is off: the list just keeps its usual order.
	}
}

/** Gives how often this person used a command. */
export function usesBy(person: string | undefined): (entry: CommandEntry) => number {
	const uses = person ? read(person) : new Map<string, number>();
	return (entry) => uses.get(nameOf(entry)) ?? 0;
}
