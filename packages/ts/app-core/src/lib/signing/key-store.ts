/** IndexedDB, because that can hold keys nothing can read out, not even this app. */

export interface SavedKey {
	pair: CryptoKeyPair;
	grant_id: string;
	/** The site it is for, as it has to be written in an action. */
	site: string;
	/** How far the clock of the site is ahead of ours, in milliseconds. */
	ahead: number;
}

const STORE = 'keys';
let database: Promise<IDBDatabase> | null = null;

function connect(): Promise<IDBDatabase> {
	database ??= new Promise<IDBDatabase>((resolve, reject) => {
		const request = indexedDB.open('slyng-signing', 1);
		request.onupgradeneeded = () => request.result.createObjectStore(STORE);
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	}).catch((err) => {
		database = null;
		throw err;
	});
	return database;
}

async function run<T>(
	mode: IDBTransactionMode,
	work: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
	const transaction = (await connect()).transaction(STORE, mode);
	const request = work(transaction.objectStore(STORE));
	return new Promise((resolve, reject) => {
		transaction.oncomplete = () => resolve(request.result);
		transaction.onabort = () => reject(transaction.error);
	});
}

export const loadKey = (slot: string): Promise<SavedKey | undefined> =>
	run('readonly', (store) => store.get(slot));

export const saveKey = (slot: string, key: SavedKey) =>
	run('readwrite', (store) => store.put(key, slot));
export const forgetKey = (slot: string) => run('readwrite', (store) => store.delete(slot));
