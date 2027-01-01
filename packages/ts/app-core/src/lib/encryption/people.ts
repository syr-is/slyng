/**
 * Whose devices we believe in. The server passes device logs along, but what
 * we saw first is what counts: it can neither add to a log nor take away from
 * it. A log that starts over has to be accepted by the person using this,
 * unless a device from the log before it says that it takes over. That also
 * covers an account whose ID changed: the server's word isn't enough for it.
 */

import {
	continues,
	readDeviceLog,
	type DeviceLog,
	type ServedPerson,
	type Signed
} from '@slyng/types';
import { loadPerson, savePerson, type KnownPerson } from './key-store';

export interface Person {
	did: string;
	/** Accepted, oldest first. The last one is in use. */
	logs: DeviceLog[];
	/** Offered by the server, and not accepted yet. */
	offered: DeviceLog[];
}

async function readAll(dids: string[], logs: Signed[][]): Promise<DeviceLog[]> {
	const read = await Promise.all(logs.map((entries) => readDeviceLog(dids, entries)));
	return read.filter((log) => log !== null);
}

const remember = (me: string, did: string, logs: DeviceLog[]) =>
	savePerson(me, { did, logs: logs.map((log) => log.entries) });

/** Checked when they were accepted, so only the text has to be read again. */
export async function accepted(known: KnownPerson | undefined): Promise<DeviceLog[] | null> {
	if (!known) return null;
	const logs = await Promise.all(
		known.logs.map((entries) => {
			const { did } = JSON.parse(entries[0].body) as { did: string };
			return readDeviceLog([did], entries);
		})
	);
	return logs.filter((log) => log !== null);
}

/**
 * What we accepted from this person, under this ID or the one they had before.
 * `peer`: the ID a conversation was encrypted with. Whatever the server says
 * about earlier IDs, they have to go on from the one we know by that name.
 */
async function before(
	me: string,
	{ did, former }: ServedPerson,
	peer?: string
): Promise<{ logs: DeviceLog[]; moved: boolean } | null> {
	const [now, then] = await Promise.all([
		loadPerson(me, did).then(accepted),
		former ? loadPerson(me, former).then(accepted) : null
	]);
	const root = then?.at(-1)?.root;
	const goesOn = !!root && !!now?.some((log) => log.root === root);
	if (then && root && !goesOn && (!now?.length || peer === former)) {
		return { logs: then, moved: true };
	}
	return now && { logs: now, moved: false };
}

/** The newest log, and those it says it took over from. */
async function lineOf(seen: DeviceLog[]): Promise<DeviceLog[]> {
	const line = seen.slice(-1);
	for (const log of seen.slice(0, -1).reverse()) {
		if (!(await continues(line[0], log))) break;
		line.unshift(log);
	}
	return line;
}

/** `hold`: from now on, they are who they are now. */
export async function meetPerson(
	me: string,
	served: ServedPerson,
	hold: boolean,
	peer?: string
): Promise<Person> {
	const { did, former } = served;
	const [known, seen] = await Promise.all([
		before(me, served, peer),
		readAll(former ? [did, former] : [did], served.logs)
	]);
	if (!known) {
		// Your own devices are approved, or made here, never just believed.
		if (did === me) return { did, logs: [], offered: seen };
		// Only the log the code on screen is made from, with what it goes back to.
		// Nobody could tell whether any others were ever theirs.
		const logs = await lineOf(seen);
		if (hold && logs.length) await remember(me, did, logs);
		return { did, logs, offered: [] };
	}

	const logs = known.logs.map((log) => seen.find((s) => s.trusted.has(log.head)) ?? log);
	let changed = known.moved || logs.some((log, i) => log.head !== known.logs[i].head);
	// Only what comes after the log in use could take its place.
	const last = seen.findIndex((s) => s.root === logs.at(-1)?.root);
	const offered: DeviceLog[] = [];
	for (const next of seen.slice(last + 1)) {
		const current = logs.at(-1);
		if (!current || logs.some((log) => log.root === next.root)) continue;
		if (!offered.length && (await continues(next, current))) {
			logs.push(next);
			changed = true;
		} else if (next.version >= current.version) offered.push(next);
	}
	if (changed) await remember(me, did, logs);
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
export async function meetMyself(device: string, served: ServedPerson): Promise<Person> {
	const me = served.did;
	const person = await meetPerson(me, served, true);
	const newest = person.offered.at(-1);
	if (!newest?.trusted.get(newest.root)?.has(device)) return person;
	await acceptPerson(me, person);
	return meetPerson(me, served, true);
}
