import { expect, type Browser, type Page } from '@playwright/test';
import {
	version1,
	type OldDevice
} from '../../../../packages/ts/app-core/src/lib/encryption/__tests__/version-1';
import { openDm, say, signUp, type Person } from './people';
import { sql } from './server';
import { row, send } from './ui';

type Old = ReturnType<typeof version1>;
interface OldWindow {
	old: Old;
	device: OldDevice;
}
type PublicDevice = Pick<OldDevice, 'id' | 'seal_key' | 'sign_key'>;

/** Record ids in queries, whatever they contain. */
export const record = (id: string) => id.replace(/:(.*)/, ':`$1`');

/** A page of the site that never starts the app, with 1.3's own device made in it. */
async function olderPage(browser: Browser, who: Person): Promise<Page> {
	const page = await who.open(browser, 'about:blank');
	await page.route('**/blank', (route) => route.fulfill({ contentType: 'text/html', body: ' ' }));
	await page.goto('/blank');
	await page.evaluate(`window.old = (${version1.toString()})()`);
	await page.evaluate(async () => {
		const w = window as unknown as OldWindow;
		w.device = await w.old.device();
	});
	return page;
}

/** What 1.3 kept in the browser. */
async function keep(
	page: Page,
	me: string,
	rows: Record<'people' | 'conversations', [string, unknown][]>
) {
	await page.evaluate(
		async ([me, rows]) => {
			const request = indexedDB.open('slyng-encryption', 1);
			request.onupgradeneeded = () => {
				for (const name of ['devices', 'people', 'conversations']) {
					request.result.createObjectStore(name);
				}
			};
			await new Promise((done, fail) => {
				request.onsuccess = done;
				request.onerror = fail;
			});
			const stores = ['devices', 'people', 'conversations'];
			const writing = request.result.transaction(stores, 'readwrite');
			writing.objectStore('devices').put((window as unknown as OldWindow).device, me);
			for (const [name, entries] of Object.entries(rows)) {
				for (const [key, value] of entries) writing.objectStore(name).put(value, `${me} ${key}`);
			}
			await new Promise((done) => (writing.oncomplete = done));
			request.result.close();
		},
		[me, rows] as const
	);
}

export interface OlderConversation {
	mine: Page;
	theirs: Page;
	epoch: { body: string; signature: string };
}

/**
 * An encrypted conversation as 1.3 left it, in two browsers and in the
 * database: one message from each person, and a file from `maren`. The pages
 * don't have the app open yet.
 */
export async function olderConversation(
	browser: Browser,
	maren: Person,
	teo: Person,
	dm: string
): Promise<OlderConversation> {
	const [mine, theirs] = await Promise.all([olderPage(browser, maren), olderPage(browser, teo)]);
	const [hers, his] = await Promise.all(
		(
			[
				[mine, maren],
				[theirs, teo]
			] as const
		).map(async ([page, { did }]) => {
			const made = await page.evaluate(async (did) => {
				const { old, device } = window as unknown as OldWindow;
				const { signed, head } = await old.entry(device, did, null, { add: device });
				const { id, seal_key, sign_key } = device;
				return { signed, head, device: { id, seal_key, sign_key } };
			}, did);
			await sql(
				`CREATE device_log CONTENT ${JSON.stringify({ did, generation: 1, seq: 0, ...made.signed, device: made.device.id, name: 'Older device' })}; UPDATE device_log SET created_at = time::now() WHERE did = '${did}'`
			);
			return made;
		})
	);

	const attached = await maren.ok('POST', '/uploads/presign', {
		filename: 'encrypted',
		mime_type: 'application/octet-stream',
		// Eight bytes, a nonce and a tag.
		size: 36,
		channel_id: dm
	});
	const written = await mine.evaluate(
		async ([channel, sender, heads, devices]) => {
			const { old, device } = window as unknown as OldWindow;
			const { key, ...epoch } = await old.epoch(
				device,
				channel,
				1,
				heads as [string, string],
				devices as OldDevice[]
			);
			const file = await old.file('dig here');
			const message = await old.message(device, sender, { body: epoch.body, key }, 'from 1.3');
			return { epoch, file, message, key: [...key] };
		},
		[dm, maren.did, [hers.head, his.head], [hers.device, his.device] as PublicDevice[]] as const
	);
	const bytes = Buffer.from(written.file.sealed, 'base64url');
	const put = await fetch(attached.signed_url, {
		method: 'PUT',
		headers: { 'content-type': 'application/octet-stream' },
		body: bytes
	});
	if (!put.ok) throw new Error(`upload failed: ${put.status}`);
	const { url } = await maren.ok('PATCH', `/uploads/${attached.upload_id}/finalize`, {});

	type Writing = [string, string, string, number[], string, unknown[]];
	const write = ([page, ...args]: [Page, ...Writing]) =>
		page.evaluate(async ([, sender, body, key, text, files]) => {
			const { old, device } = window as unknown as OldWindow;
			return old.message(device, sender, { body, key: new Uint8Array(key) }, text, files);
		}, args as Writing);
	const { body } = written.epoch;
	const file = {
		url,
		key: written.file.key,
		filename: 'map.txt',
		mime_type: 'text/plain',
		size: 8
	};
	const messages = [
		[maren, await write([mine, dm, maren.did, body, written.key, 'Maren, in 1.3', [file]])],
		[teo, await write([theirs, dm, teo.did, body, written.key, 'Teo, in 1.3', []])]
	] as const;
	for (const [who, encrypted] of messages) {
		const { id } = await say(who, dm, 'to be replaced');
		await sql(`UPDATE ${record(id)} SET content = '', encrypted = ${JSON.stringify(encrypted)}`);
	}

	const { keys, ...epoch } = written.epoch;
	const channel = record(dm);
	await sql(`UPDATE ${channel} SET encrypted = true;
		CREATE conversation_epoch SET channel_id = ${channel}, epoch = 1, body = ${JSON.stringify(epoch.body)}, signature = '${epoch.signature}', created_at = time::now();
		${keys
			.map(({ device, sealed }) => {
				const did = device === hers.device.id ? maren.did : teo.did;
				return `CREATE conversation_key SET channel_id = ${channel}, epoch = 1, did = '${did}', device = '${device}', by = '${hers.device.id}', sealed = '${sealed}';`;
			})
			.join('\n')}`);

	const people = [
		[maren.did, { did: maren.did, logs: [[hers.signed]] }],
		[teo.did, { did: teo.did, logs: [[his.signed]] }]
	] as [string, unknown][];
	await keep(mine, maren.did, { people, conversations: [[dm, { channel: dm, peer: teo.did }]] });
	await keep(theirs, teo.did, { people, conversations: [[dm, { channel: dm, peer: maren.did }]] });
	return { mine, theirs, epoch };
}

export const composer = (page: Page) => page.getByRole('textbox', { name: /^Message / });
export const warning = (page: Page) => page.getByText('security code changed');

export const logsOf = async ({ did }: Person) =>
	(await sql(`SELECT * FROM device_log WHERE did = '${did}' ORDER BY generation, seq`))[0].map(
		({ body, generation }: { body: string; generation: number }) => ({
			...JSON.parse(body),
			generation
		})
	);
export const keysOf = async ({ did }: Person): Promise<{ sealed: string; epoch: number }[]> =>
	(await sql(`SELECT sealed, epoch FROM conversation_key WHERE did = '${did}' ORDER BY epoch`))[0];

/** What the browser keeps under someone's name, apart from keys that can't be looked at. */
export const deviceIn = (page: Page, did: string) =>
	page.evaluate(async (did) => {
		const request = indexedDB.open('slyng-encryption');
		await new Promise((done) => (request.onsuccess = done));
		const get = request.result.transaction('devices').objectStore('devices').get(did);
		await new Promise((done) => (get.onsuccess = done));
		request.result.close();
		const { id, kem_key, kemPrivate, next } = get.result ?? {};
		return { id, kem: !!kem_key, readable: kemPrivate?.lock.extractable, waiting: !!next };
	}, did);

/** Both people with such a conversation, neither of them in the app yet. */
export async function older(browser: Browser, join = signUp) {
	const [maren, teo] = await Promise.all([join('Maren'), join('Teo')]);
	const dm = await openDm(maren, teo);
	const pages = await olderConversation(browser, maren, teo, dm);
	return { maren, teo, dm, path: `/channels/@me/${dm}`, ...pages };
}

export async function reads(page: Page) {
	await expect(row(page, 'Maren, in 1.3')).toBeVisible();
	await expect(row(page, 'Teo, in 1.3')).toBeVisible();
	const download = page.waitForEvent('download');
	await page.getByRole('button', { name: /map\.txt/ }).click();
	const chunks: Buffer[] = [];
	for await (const chunk of await (await download).createReadStream()) chunks.push(chunk as Buffer);
	expect(Buffer.concat(chunks).toString()).toBe('dig here');
}

export async function finds(page: Page, text: string) {
	await page.getByRole('button', { name: 'Search this conversation' }).click();
	await page.getByRole('combobox', { name: 'Search this conversation' }).fill(text);
	const results = page.getByRole('list', { name: 'Results' }).getByRole('listitem');
	await expect(results).toHaveCount(1);
	await page.getByRole('button', { name: 'Close search' }).click();
}

/** Both write, and both read it, without anybody being warned. */
export async function talk(mine: Page, theirs: Page, about: string) {
	await send(mine, `Maren ${about}`);
	await expect(row(theirs, `Maren ${about}`)).toBeVisible();
	await send(theirs, `Teo ${about}`);
	await expect(row(mine, `Teo ${about}`)).toBeVisible();
	for (const page of [mine, theirs]) {
		await expect(warning(page)).toHaveCount(0);
		await expect(page.getByText("couldn't be verified")).toHaveCount(0);
	}
}
