/** This browser's place among your devices for encrypted messages. */

import {
	EpochSchema,
	WsOp,
	deviceId,
	isCurrent,
	parseSigned,
	trustedNow,
	type CurrentKeys,
	type DeviceApprove,
	type DeviceLog,
	type DeviceRequest,
	type DeviceStart,
	type DevicesView,
	type HeldKey,
	type IdentityChanged,
	type PassedKeys
} from '@slyng/types';
import { RequestError, idpJson } from '../idp-fetch';
import { onWsEvent } from '../stores/ws.svelte';
import {
	allConversations,
	allPeople,
	changeOwner,
	loadConversation,
	loadDevice,
	loadPerson,
	saveConversation,
	saveDevice,
	savePerson,
	type KnownConversation,
	type KnownPerson
} from './key-store';
import {
	approvalCode,
	changeDevices,
	createDevice,
	openEpochKey,
	openHandover,
	passKeyOn,
	sealHandover,
	takeOver,
	type Device
} from './message-keys';
import { acceptPerson, accepted, meetMyself, type Person } from './people';

/**
 * `new`: not approved. `waiting`: asked for it. `confirm`: approved, and the
 * person still has to say it was them, since a server could approve us into an
 * account of its own making.
 */
export type DeviceStatus = 'loading' | 'unsupported' | 'new' | 'waiting' | 'confirm' | 'ready';

export interface MyDevice {
	id: string;
	name: string;
	added_at: string;
	current: boolean;
}

export interface WaitingDevice extends DeviceRequest {
	code: string[];
}

/** Everything needed to act as this device. */
export interface Me {
	did: string;
	device: Device;
	person: Person;
	log: DeviceLog;
}

let did: string | null = null;
let device: Device | null = null;
let person: Person | null = null;
let view: DevicesView | null = null;

let status = $state<DeviceStatus>('loading');
let code = $state<string[]>([]);
let list = $state<MyDevice[]>([]);
let waiting = $state<WaitingDevice[]>([]);
/** Other devices exist, but no conversation is encrypted. */
let replaceable = $state(false);

export function getDevices() {
	return {
		get status() {
			return status;
		},
		/** To compare with the device that approves this one. */
		get code() {
			return code;
		},
		get list() {
			return list;
		},
		/** Devices asking to be approved, this one left out. */
		get waiting() {
			return waiting;
		}
	};
}

const listeners = new Set<() => void>();
/** Runs when what this device may read could have changed. */
export function onDevicesChange(run: () => void): void {
	listeners.add(run);
}

const path = '/encryption/devices';
const post = (to: string, body: unknown) =>
	idpJson(to, { method: 'POST', body: JSON.stringify(body) });

const inUse = (p: Person) => p.offered.at(-1) ?? p.logs.at(-1);

function deviceName(): string {
	const ua = navigator.userAgent;
	const system = /iPhone|iPad/.test(ua)
		? 'iPhone or iPad'
		: /Android/.test(ua)
			? 'Android'
			: /Mac/.test(ua)
				? 'Mac'
				: /Windows/.test(ua)
					? 'Windows'
					: 'Linux';
	const app =
		'__TAURI_INTERNALS__' in window
			? 'Slyng app'
			: /Edg\//.test(ua)
				? 'Edge'
				: /Firefox\//.test(ua)
					? 'Firefox'
					: /Chrome\//.test(ua)
						? 'Chrome'
						: /Safari\//.test(ua)
							? 'Safari'
							: 'Browser';
	return `${app} on ${system}`;
}

/** Tabs share the keys, so only one of them may make some. */
const alone = async <T>(run: () => Promise<T>): Promise<T> =>
	await navigator.locks.request('slyng-encryption', run);

/** `former`: our ID before it changed. What we knew may still be kept under it. */
const ownDevice = (me: string, former: string | null): Promise<Device> =>
	alone(async () => {
		if (former) await changeOwner(former, me);
		const existing = await loadDevice(me);
		if (existing) return existing;
		const made = await createDevice();
		await saveDevice(me, made);
		return made;
	});

/** Call once signed in. An account's first device registers by itself. */
export async function startDevices(me: string): Promise<void> {
	if (did !== me) device = null;
	did = me;
	if (!globalThis.crypto?.subtle || !globalThis.indexedDB || !navigator.locks) {
		status = 'unsupported';
		return;
	}
	const unsupported = (err: unknown) => {
		console.warn('[encryption] no place to keep keys', err);
		status = 'unsupported';
	};
	let known: Device | undefined;
	try {
		known = await loadDevice(me);
	} catch (err) {
		return unsupported(err);
	}
	const former = known ? null : (await idpJson<DevicesView>(path)).former;
	try {
		device = await ownDevice(me, former);
	} catch (err) {
		return unsupported(err);
	}
	await refreshDevices();
	if (!view?.logs.length && status === 'new') {
		// Another tab may get there first; either way there is a device now.
		await becomeFirst(false).catch(() => refreshDevices());
	}
}

interface Look {
	me: string;
	own: Device;
	seen: DevicesView;
	met: Person;
}

async function look(me: string, own: Device): Promise<Look> {
	const seen = await idpJson<DevicesView>(`${path}?device=${own.id}`);
	return { me, own, seen, met: await meetMyself(own.id, { did: me, ...seen }) };
}

/**
 * Starts a new log when the one we are in is from before ML-KEM, or under the
 * ID we had before, and brings along the keys of our conversations. True when
 * it's worth another look at what the server has.
 */
async function moveOn({ me, own, met }: Look): Promise<boolean> {
	const newest = inUse(met);
	const isIn = !!newest && trustedNow(newest).has(own.id);
	// Approved, but not confirmed here yet.
	if (isIn && met.offered.length) return false;
	if (isCurrent(own) && (!isIn || newest.did === me)) return false;

	return alone(async () => {
		const stored = await loadDevice(me);
		if (stored && stored.id !== own.id) {
			// Another tab was faster.
			device = stored;
			return true;
		}
		const next = isCurrent(own) ? own : (stored?.next ?? (await createDevice()));
		if (isIn) {
			if (next !== own) await saveDevice(me, { ...own, next });
			const body: DeviceStart = {
				entry: await takeOver(own, next, me, newest),
				name: deviceName(),
				reset: false,
				passed: await passOn(own, next)
			};
			try {
				await post(path, body);
			} catch (err) {
				if (err instanceof RequestError && err.status === 409) return true;
				// Reading still works with the old keys. Next time, maybe.
				console.warn("[encryption] couldn't move on to new keys", err);
				return false;
			}
		}
		// The old private keys are gone with this, and nothing is sealed for them.
		await saveDevice(me, next);
		device = next;
		return true;
	});
}

/** What `own` can read, sealed once more for `to`. Reading it checks who made each key. */
async function passOn(own: Device, to: CurrentKeys): Promise<PassedKeys> {
	const held = await idpJson<HeldKey[]>(`${path}/keys?device=${own.id}`);
	const keys = await Promise.all(
		held.map(async ({ channel_id, epoch: signed, by, sealed }) => {
			const epoch = parseSigned(EpochSchema, signed);
			if (!epoch || !by || epoch.channel !== channel_id) return null;
			const key = await openEpochKey(own, epoch, sealed, by).catch(() => null);
			return (
				key && { channel_id, epoch: epoch.epoch, sealed: await passKeyOn(own, to, epoch, key) }
			);
		})
	);
	const opened = keys.filter((k) => k !== null);
	if (opened.length < held.length) {
		console.warn(`[encryption] ${held.length - opened.length} keys couldn't be opened`);
	}
	return { keys: opened, held: held.length };
}

let latest = 0;
/** To tell whether anything changed for the conversations. */
let state = '';
export async function refreshDevices(): Promise<void> {
	if (!did || !device) return;
	const turn = ++latest;
	let found = await look(did, device);
	for (let tries = 0; tries < 3 && (await moveOn(found)); tries++) {
		found = await look(did, device);
	}
	const { me, own, seen, met } = found;
	const log = inUse(met);
	const trusted = log ? trustedNow(log) : new Set<string>();
	const asked = await Promise.all(
		seen.requests.map(async (request) => ({ ...request, device: await deviceId(request) }))
	);
	const others = await Promise.all(
		asked
			.filter((r) => r.device !== own.id && log)
			.map(async (r) => ({ ...r, code: await approvalCode(log?.root ?? '', r.device) }))
	);
	const mine = log ? await approvalCode(log.root, own.id) : [];
	if (turn !== latest || me !== did) return;

	const before = state;
	view = seen;
	person = met;
	code = mine;
	waiting = others;
	replaceable = !seen.in_use;
	list = [...trusted].map((id) => ({
		id,
		name: seen.names[id]?.name || 'Unnamed device',
		added_at: seen.names[id]?.added_at ?? '',
		current: id === own.id
	}));
	status = !trusted.has(own.id)
		? asked.some((r) => r.device === own.id)
			? 'waiting'
			: 'new'
		: met.offered.length
			? 'confirm'
			: 'ready';
	state = [me, status, log?.head, met.logs.length].join();
	if (state !== before) for (const run of listeners) run();
}

/** Null until this device is approved. */
export function myself(): Me | null {
	const log = person?.logs.at(-1);
	if (status !== 'ready' || !did || !device || !person || !log) return null;
	return { did, device, person, log };
}

function current() {
	if (!did || !device || !isCurrent(device)) {
		throw new Error("This browser can't open encrypted messages");
	}
	return { did, device };
}

async function becomeFirst(reset: boolean): Promise<void> {
	const { did, device } = current();
	const entry = await changeDevices(device, did, null, { add: device });
	const body: DeviceStart = { entry, name: deviceName(), reset };
	await post(path, body);
	await refreshDevices();
}

/** Leaves the other devices behind, and what they could read. */
export const resetDevices = () => becomeFirst(true);

/** Before anything that needs encryption: true when this device can go ahead. */
export async function prepareDevice(): Promise<boolean> {
	if (did && !device && status === 'loading') await startDevices(did);
	// Another device may have turned encryption on somewhere since we last asked.
	if (status === 'loading' || status === 'new') await refreshDevices();
	if (status === 'new') {
		const { did } = current();
		// Starting over costs history unless there is none, and the server's word
		// isn't enough for that. Otherwise the person is asked first.
		if (replaceable && !(await allConversations(did)).length) await resetDevices();
		else await askForApproval();
	}
	return getDevices().status === 'ready';
}

export async function askForApproval(): Promise<void> {
	const { device } = current();
	const { seal_key, sign_key, kem_key } = device;
	await post(`${path}/requests`, { seal_key, sign_key, kem_key, name: deviceName() });
	await refreshDevices();
}

interface Handover {
	people: KnownPerson[];
	conversations: KnownConversation[];
}

/** For another device of yours: whom you trust, so it needn't take our server's word. */
async function makeHandover(me: Me, to: DeviceRequest): Promise<string> {
	const content: Handover = {
		people: await allPeople(me.did),
		conversations: await allConversations(me.did)
	};
	return sealHandover(me.device, to, content);
}

/** The codes were the same: believe in this account, and what we were handed. */
export async function confirmApproval(): Promise<void> {
	const { did, device } = current();
	const log = person && inUse(person);
	const by = view?.handover && log?.devices.get(view.handover.by);
	if (!person || !log || !by || !view?.handover) throw new Error('Nobody approved this device yet');
	const given = (await openHandover(device, by, view.handover.sealed)) as Handover;
	for (const other of given.people) {
		if (other.did !== did && !(await loadPerson(did, other.did))) await savePerson(did, other);
	}
	for (const known of given.conversations) {
		if (!(await loadConversation(did, known.channel))) await saveConversation(did, known);
	}
	// With our own logs from before this one, or older messages couldn't be checked.
	const handed = (await accepted(given.people.find((p) => p.did === did))) ?? [];
	const earlier = handed.at(-1)?.root === log.root ? handed.slice(0, -1) : [];
	const known = new Set(person.logs.map((l) => l.root));
	const logs = [...person.logs, ...earlier.filter((l) => !known.has(l.root))];
	await acceptPerson(did, { ...person, logs });
	await refreshDevices();
}

/** Let another device of yours in, with all this one can read. */
export async function approveDevice(request: DeviceRequest): Promise<void> {
	for (let tries = 0; ; tries++) {
		const me = myself();
		if (!me) throw new Error('This device has to be approved first');
		const body: DeviceApprove = {
			...(await passOn(me.device, request)),
			entry: await changeDevices(me.device, me.did, me.log, { add: request }),
			handover: await makeHandover(me, request)
		};
		try {
			await post(`${path}/approve`, body);
			break;
		} catch (err) {
			if (!(err instanceof RequestError) || err.status !== 409 || tries === 2) throw err;
			await refreshDevices();
		}
	}
	await refreshDevices();
}

export async function refuseDevice(request: DeviceRequest): Promise<void> {
	await idpJson(`${path}/requests/${encodeURIComponent(request.id)}`, { method: 'DELETE' });
	await refreshDevices();
}

export async function removeDevice(id: string): Promise<void> {
	const me = myself();
	if (!me) throw new Error('This device has to be approved first');
	await post(`${path}/remove`, {
		entry: await changeDevices(me.device, me.did, me.log, { remove: id })
	});
	await refreshDevices();
}

onWsEvent(WsOp.ENCRYPTION_UPDATE, (data) => {
	const { did: whose } = data as { did?: string };
	if (whose !== did) return;
	refreshDevices().catch((err) => console.warn('[encryption]', err));
});

/** Everything goes on under the new ID, starting with a log that says so. */
onWsEvent(WsOp.IDENTITY_CHANGED, (data) => {
	const { from, to } = data as IdentityChanged;
	if (from === did) startDevices(to).catch((err) => console.warn('[encryption]', err));
});

// Back online: a device may have asked, or been removed, in the meantime.
onWsEvent(WsOp.READY, () => {
	if (view) refreshDevices().catch((err) => console.warn('[encryption]', err));
});
