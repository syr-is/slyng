/** This browser's place among your devices for encrypted messages. */

import {
	WsOp,
	deviceId,
	trustedNow,
	type DeviceLog,
	type DeviceRequest,
	type DeviceStart,
	type DevicesView
} from '@slyng/types';
import { RequestError, idpJson } from '../idp-fetch';
import { onWsEvent } from '../stores/ws.svelte';
import {
	allConversations,
	allPeople,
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
	openHandover,
	sealHandover,
	type Device
} from './message-keys';
import { acceptPerson, meetPerson, type Person } from './people';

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
/** Other devices exist, but nothing was ever encrypted for them. */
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
async function ownDevice(me: string): Promise<Device> {
	return navigator.locks.request('slyng-encryption', async () => {
		const existing = await loadDevice(me);
		if (existing) return existing;
		const made = await createDevice();
		await saveDevice(me, made);
		return made;
	});
}

/** Call once signed in. An account's first device registers by itself. */
export async function startDevices(me: string): Promise<void> {
	did = me;
	if (!globalThis.crypto?.subtle || !globalThis.indexedDB || !navigator.locks) {
		status = 'unsupported';
		return;
	}
	try {
		device = await ownDevice(me);
	} catch (err) {
		console.warn('[encryption] no place to keep keys', err);
		status = 'unsupported';
		return;
	}
	await refreshDevices();
	if (!view?.logs.length && status === 'new') {
		// Another tab may get there first; either way there is a device now.
		await becomeFirst(false).catch(() => refreshDevices());
	}
}

let latest = 0;
/** To tell whether anything changed for the conversations. */
let state = '';
export async function refreshDevices(): Promise<void> {
	if (!did || !device) return;
	const turn = ++latest;
	const seen = await idpJson<DevicesView>(`${path}?device=${device.id}`);
	const met = await meetPerson(did, did, seen.logs, true);
	const log = inUse(met);
	const trusted = log ? trustedNow(log) : new Set<string>();
	const own = device;
	const asked = await Promise.all(
		seen.requests.map(async (request) => ({ ...request, device: await deviceId(request) }))
	);
	const others = await Promise.all(
		asked
			.filter((r) => r.device !== own.id && log)
			.map(async (r) => ({ ...r, code: await approvalCode(log?.root ?? '', r.device) }))
	);
	const mine = log ? await approvalCode(log.root, own.id) : [];
	if (turn !== latest) return;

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
	state = [status, log?.head, met.logs.length].join();
	if (state !== before) for (const run of listeners) run();
}

/** Null until this device is approved. */
export function myself(): Me | null {
	const log = person?.logs.at(-1);
	if (status !== 'ready' || !did || !device || !person || !log) return null;
	return { did, device, person, log };
}

function current() {
	if (!did || !device) throw new Error("This browser can't open encrypted messages");
	return { did, device };
}

async function becomeFirst(reset: boolean): Promise<void> {
	const { did, device } = current();
	const entry = await changeDevices(device, did, null, { add: device });
	const body: DeviceStart = { entry, name: deviceName(), reset };
	const known = (await loadPerson(did, did)) ?? { did, logs: [] };
	// Before the server spreads the news, so it is recognised as our own doing.
	await savePerson(did, { did, logs: [...known.logs, [entry]] });
	try {
		await post(path, body);
	} catch (err) {
		if (err instanceof RequestError) await savePerson(did, known);
		throw err;
	}
	await refreshDevices();
}

/** Leaves the other devices behind, and what they could read. */
export const resetDevices = () => becomeFirst(true);

/** Before anything that needs encryption: true when this device can go ahead. */
export async function prepareDevice(): Promise<boolean> {
	if (status === 'loading') await refreshDevices();
	if (status === 'new') {
		if (replaceable) await resetDevices();
		else await askForApproval();
	}
	return getDevices().status === 'ready';
}

export async function askForApproval(): Promise<void> {
	const { device } = current();
	const { seal_key, sign_key } = device;
	await post(`${path}/requests`, { seal_key, sign_key, name: deviceName() });
	await refreshDevices();
}

interface Handover {
	people: KnownPerson[];
	conversations: KnownConversation[];
}

/** For another device of yours: whom you trust, so it needn't take our server's word. */
export async function makeHandover(me: Me, to: DeviceRequest): Promise<string> {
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
	await acceptPerson(did, person);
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

// Back online: a device may have asked, or been removed, in the meantime.
onWsEvent(WsOp.READY, () => {
	if (view) refreshDevices().catch((err) => console.warn('[encryption]', err));
});
