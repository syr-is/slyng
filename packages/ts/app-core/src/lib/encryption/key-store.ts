/**
 * What this browser remembers about encrypted messages. It lives in IndexedDB
 * because that can hold keys nothing can read out, not even this app.
 */

import type { Signed } from '@slyng/types';
import type { Device } from './message-keys';

/** Someone's device logs as we accepted them, one per reset, oldest first. */
export interface KnownPerson {
	did: string;
	logs: Signed[][];
}

/** Once seen encrypted, a conversation stays so, with the same person. */
export interface KnownConversation {
	channel: string;
	peer: string;
}

type Store = 'devices' | 'people' | 'conversations';

let database: Promise<IDBDatabase> | null = null;

function connect(): Promise<IDBDatabase> {
	database ??= new Promise<IDBDatabase>((resolve, reject) => {
		const request = indexedDB.open('slyng-encryption', 1);
		request.onupgradeneeded = () => {
			for (const name of ['devices', 'people', 'conversations']) {
				request.result.createObjectStore(name);
			}
		};
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	}).catch((err) => {
		database = null;
		throw err;
	});
	return database;
}

async function run<T>(
	store: Store,
	mode: IDBTransactionMode,
	work: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
	const transaction = (await connect()).transaction(store, mode);
	const request = work(transaction.objectStore(store));
	return new Promise((resolve, reject) => {
		transaction.oncomplete = () => resolve(request.result);
		transaction.onabort = () => reject(transaction.error);
	});
}

/** Several accounts can take turns in one browser. */
const under = (me: string, id: string) => `${me} ${id}`;

export const loadDevice = (me: string): Promise<Device | undefined> =>
	run('devices', 'readonly', (s) => s.get(me));
export const saveDevice = (me: string, device: Device) =>
	run('devices', 'readwrite', (s) => s.put(device, me));

export const loadPerson = (me: string, did: string): Promise<KnownPerson | undefined> =>
	run('people', 'readonly', (s) => s.get(under(me, did)));
export const savePerson = (me: string, person: KnownPerson) =>
	run('people', 'readwrite', (s) => s.put(person, under(me, person.did)));

export const loadConversation = (
	me: string,
	channel: string
): Promise<KnownConversation | undefined> =>
	run('conversations', 'readonly', (s) => s.get(under(me, channel)));
export const saveConversation = (me: string, known: KnownConversation) =>
	run('conversations', 'readwrite', (s) => s.put(known, under(me, known.channel)));

/**
 * After our own ID changed. The device, the people and the conversations we knew
 * are the same ones. Does nothing for an ID that this browser doesn't know, or
 * when the new one has a device already.
 */
export async function changeOwner(from: string, to: string): Promise<void> {
	const transaction = (await connect()).transaction(
		['devices', 'people', 'conversations'],
		'readwrite'
	);
	const devices = transaction.objectStore('devices');
	const old = devices.get(from);
	const taken = devices.count(to);
	taken.onsuccess = () => {
		if (!old.result || taken.result) return;
		devices.put(old.result, to);
		devices.delete(from);
		for (const name of ['people', 'conversations']) {
			const store = transaction.objectStore(name);
			const cursor = store.openCursor(mine(from));
			cursor.onsuccess = () => {
				const row = cursor.result;
				if (!row) return;
				store.put(row.value, to + String(row.key).slice(from.length));
				row.delete();
				row.continue();
			};
		}
	};
	return new Promise((resolve, reject) => {
		transaction.oncomplete = () => resolve();
		transaction.onabort = () => reject(transaction.error);
	});
}

const mine = (me: string) => IDBKeyRange.bound(under(me, ''), under(me, '\uffff'));

export const allPeople = (me: string): Promise<KnownPerson[]> =>
	run('people', 'readonly', (s) => s.getAll(mine(me)));
export const allConversations = (me: string): Promise<KnownConversation[]> =>
	run('conversations', 'readonly', (s) => s.getAll(mine(me)));
