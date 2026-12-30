/**
 * Whose devices we believe in. The server passes device logs along, but what
 * we saw first is what counts: it can neither add to a log nor take away from
 * it, and a log that starts over has to be accepted by the person using this.
 */

import { readDeviceLog, type DeviceLog, type Signed } from '@slyng/types';
import { loadPerson, savePerson } from './key-store';

export interface Person {
	did: string;
	/** Accepted, one per reset. The last one is in use. */
	logs: DeviceLog[];
	/** Offered by the server, and not accepted yet. */
	offered: DeviceLog[];
}

async function readAll(did: string, logs: Signed[][]): Promise<DeviceLog[]> {
	const read = await Promise.all(logs.map((entries) => readDeviceLog(did, entries)));
	return read.filter((log) => log !== null);
}

const remember = (me: string, did: string, logs: DeviceLog[]) =>
	savePerson(me, { did, logs: logs.map((log) => log.entries) });

/** `hold`: from now on, they are who they are now. */
export async function meetPerson(
	me: string,
	did: string,
	served: Signed[][],
	hold: boolean
): Promise<Person> {
	const [known, seen] = await Promise.all([loadPerson(me, did), readAll(did, served)]);
	if (!known) {
		// Your own devices are approved, or made here, never just believed.
		if (did === me) return { did, logs: [], offered: seen };
		// Only the log the code on screen is made from. Nobody could tell whether
		// earlier ones were ever theirs.
		const logs = seen.slice(-1);
		if (hold && logs.length) await remember(me, did, logs);
		return { did, logs, offered: [] };
	}

	const before = await readAll(did, known.logs);
	const logs = before.map((log) => seen.find((s) => s.trusted.has(log.head)) ?? log);
	if (logs.some((log, i) => log.head !== before[i].head)) await remember(me, did, logs);
	// Only what comes after the log in use could take its place.
	const last = seen.findIndex((s) => s.root === logs.at(-1)?.root);
	const offered = seen.slice(last + 1).filter((s) => !logs.some((log) => log.root === s.root));
	return { did, logs, offered };
}

/** Go on with the newest log, the one the code on screen is made from. */
export async function acceptPerson(me: string, { did, logs, offered }: Person): Promise<void> {
	await remember(me, did, [...logs, ...offered.slice(-1)]);
}

/**
 * Your own account. A log that `device` began is this browser's own doing, as
 * nobody else has its keys. Any other has to be confirmed by the person.
 */
export async function meetMyself(me: string, device: string, served: Signed[][]): Promise<Person> {
	const person = await meetPerson(me, me, served, true);
	const newest = person.offered.at(-1);
	if (!newest?.trusted.get(newest.root)?.has(device)) return person;
	await acceptPerson(me, person);
	return meetPerson(me, me, served, true);
}
