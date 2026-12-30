import { expect, test, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { API_URL, OTHER_API_URL, OTHER_WEB_URL } from '../lib/env';
import { request, signUp, type Person } from '../lib/people';
import { makeExport, openZip, readyExport, replaceInZip, saveExport } from '../lib/transfers';

const PICTURE = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg==',
	'base64'
);

const writePost = (who: Person, content: string) =>
	who.ok('POST', '/posts', {
		type: 'blog',
		content_type: 'markdown',
		title: 'From the workbench',
		content,
		status: 'completed'
	});

async function importInSettings(page: Page, file: string) {
	await page.goto('/settings?tab=identity');
	await page.getByLabel('File to import').setInputFiles(file);
}

test('an account moves to another server with its ID, profile and posts', async ({
	browser
}, info) => {
	const maren = await signUp('Maren');
	const { data: asset } = await maren.ok('POST', '/user/profile-asset', {
		kind: 'avatar',
		filename: 'fern.png',
		mime_type: 'image/png',
		size: PICTURE.length
	});
	const put = await fetch(asset.signed_url, {
		method: 'PUT',
		body: PICTURE,
		headers: { 'Content-Type': 'image/png' }
	});
	expect(put.ok).toBe(true);
	await maren.ok('PATCH', '/user/profile', {
		bio: 'Fixes sewing machines',
		avatar_url: asset.final_url
	});
	await writePost(maren, 'It was the belt.');

	const page = await maren.open(browser, '/settings');
	await page.getByRole('button', { name: 'Export and import' }).click();
	await page.getByRole('button', { name: 'Export', exact: true }).click();
	// Sooner than the page would ask by itself, so the news came from the worker.
	await expect(page.getByText('Your export is ready')).toBeVisible({ timeout: 15_000 });
	await page.getByRole('button', { name: 'Download', exact: true }).click();
	const dialog = page.getByRole('dialog', { name: 'Download your export' });
	await dialog.getByLabel('Password').fill(maren.password);
	const download = page.waitForEvent('download');
	await dialog.getByRole('button', { name: 'Download' }).click();
	const file = info.outputPath('account.zip');
	await (await download).saveAs(file);
	expect((await download).suggestedFilename()).toMatch(
		new RegExp(`^slyng-${maren.username}-\\d{4}-\\d\\d-\\d\\d\\.zip$`)
	);

	const zip = openZip(file);
	const manifest = zip.json('manifest.json');
	expect(manifest.did).toBe(maren.did);
	expect(manifest.unsigned).toBeUndefined();
	const { signature, ...signed } = manifest;
	expect(signature.signature).toMatch(/^z\w+$/);
	expect(JSON.parse(signature.signed_payload_json)).toEqual(signed);
	expect(Object.keys(manifest.files).sort()).toEqual(
		zip.names.filter((name) => name !== 'manifest.json').sort()
	);
	for (const [name, sum] of Object.entries(manifest.files)) {
		expect([name, createHash('sha256').update(zip.bytes(name)).digest('hex')]).toEqual([name, sum]);
	}

	const other = await (await browser.newContext({ baseURL: OTHER_WEB_URL })).newPage();
	await other.goto('/login');
	await other.getByText('Local account', { exact: true }).click();
	await other.getByRole('button', { name: 'New account' }).click();
	await other.getByRole('button', { name: 'Already have an identity? Import it' }).click();
	await other.getByLabel('Your export (.zip)').setInputFiles(file);
	await other.getByRole('button', { name: 'Upload' }).click();
	await other.getByLabel('New username').fill(maren.username, { timeout: 30_000 });
	await other.getByLabel('Password').fill(maren.password);
	await other.getByRole('button', { name: 'Import & sign in' }).click();
	await other.getByText("I've saved it somewhere safe").click();
	await other.getByRole('button', { name: 'Continue' }).click();
	await other.waitForURL(/\/channels\//);
	// The app may still be on its way to the channel, which cancels this.
	await expect(() => other.goto('/settings?tab=identity')).toPass();
	await expect(other.getByText('Import finished: 1 posts')).toBeVisible({ timeout: 30_000 });
	await expect(other.getByText('The file is signed with your key')).toBeVisible();

	const at = async (api: string, path: string) =>
		(await fetch(`${api}/api/public/${path}/${encodeURIComponent(maren.did)}`)).json();
	const [before, after] = [await at(API_URL, 'profile'), await at(OTHER_API_URL, 'profile')];
	expect(after.data.did).toBe(maren.did);
	expect(after.data.display_name).toBe('Maren');
	expect(after.data.bio).toBe('Fixes sewing machines');
	// The picture came along, and isn't loaded from the old server.
	expect(after.data.avatar_url).not.toBe(before.data.avatar_url);
	expect(after.data.avatar_url).toContain('/slyng-other/');
	const picture = await fetch(after.data.avatar_url);
	expect(picture.status).toBe(200);
	expect(Buffer.from(await picture.arrayBuffer()).equals(PICTURE)).toBe(true);
	expect(JSON.stringify(await at(OTHER_API_URL, 'posts'))).toContain('It was the belt.');
});

test('two people exporting at once each get their own account', async () => {
	const people = await Promise.all([signUp('Maren'), signUp('Teo')]);
	await Promise.all(people.map((who) => writePost(who, `Written by ${who.name}`)));
	await Promise.all(people.map(makeExport));
	for (const who of people) {
		const file = test.info().outputPath(`${who.name}.zip`);
		await saveExport(who, file);
		const zip = openZip(file);
		expect(zip.json('identity.json').did).toBe(who.did);
		const posts = zip.json('records/posts.json');
		expect(posts.map((p: any) => p.record.content)).toEqual([`Written by ${who.name}`]);
	}
});

test('one export runs at a time, and a new one replaces the last', async () => {
	const maren = await signUp('Maren');
	const start = () => maren.call('POST', '/identity/export');
	const both = await Promise.all([start(), start()]);
	expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
	expect(both.find((r) => r.status === 409)!.body.message).toContain('already running');

	const first = await readyExport(maren);
	const second = await makeExport(maren);
	expect(second.id).not.toBe(first.id);
	expect((await maren.call('DELETE', `/identity/transfers/${first.id}`)).status).toBe(404);
	await maren.ok('DELETE', `/identity/transfers/${second.id}`);
	expect((await maren.ok('GET', '/identity/transfers')).export).toBeNull();
});

test('you are told your export is ready wherever you are in the app', async ({ browser }) => {
	const maren = await signUp('Maren');
	const page = await maren.open(browser);
	const loaded = page.waitForResponse((r) => r.url().endsWith('/identity/transfers'));
	await page.reload();
	await loaded;
	await maren.ok('POST', '/identity/export');
	await expect(page.getByText('Your export is ready to download')).toBeVisible({ timeout: 15_000 });
});

test("somebody else's export or move is out of reach", async () => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const { id } = await makeExport(maren);
	const { password } = teo;

	expect((await teo.ok('GET', '/identity/transfers')).export).toBeNull();
	expect((await teo.call('DELETE', `/identity/transfers/${id}`)).status).toBe(404);
	expect((await teo.call('POST', '/identity/export/download', { password })).status).toBe(404);
	expect((await request('GET', '/identity/transfers')).status).toBe(403);
	expect((await request('GET', `/identity/export/file/${'0'.repeat(64)}`)).status).toBe(404);
	expect((await readyExport(maren)).id).toBe(id);

	const { body: move } = await request('POST', '/auth/import', { size: 1000 });
	const guess = { id: move.transfer.id, token: '0'.repeat(64) };
	const account = { ...guess, username: `teo_${id.slice(0, 8)}`, password };
	for (const [path, body] of [
		['/auth/import/status', guess],
		['/auth/import/uploaded', guess],
		['/auth/register-with-import', account],
		// An ordinary export has no token to know.
		['/auth/import/status', { id, token: '' }]
	] as const) {
		expect([path, (await request('POST', path, body)).status]).toEqual([path, 404]);
	}
	expect(
		(await request('POST', '/auth/import/status', { ...guess, token: move.token })).body
	).toMatchObject({
		id: move.transfer.id,
		status: 'uploading'
	});
});

test("a changed file or somebody else's is refused, and your own is accepted", async ({
	browser
}, info) => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	await writePost(maren, 'It was the belt.');
	await makeExport(maren);
	const [good, changed] = [info.outputPath('good.zip'), info.outputPath('changed.zip')];
	await saveExport(maren, good);
	await saveExport(maren, changed);
	const posts = JSON.stringify(openZip(good).json('records/posts.json'));
	replaceInZip(changed, 'records/posts.json', posts.replace('the belt', 'the motor'));

	const page = await maren.open(browser);
	await importInSettings(page, changed);
	await expect(page.getByRole('alert')).toContainText('damaged or was changed', {
		timeout: 20_000
	});
	expect(
		JSON.stringify(await maren.ok('GET', `/public/posts/${encodeURIComponent(maren.did)}`))
	).not.toContain('the motor');
	await importInSettings(page, good);
	await expect(page.getByText('Import finished: 1 posts')).toBeVisible({ timeout: 20_000 });

	const theirs = await teo.open(browser);
	await importInSettings(theirs, good);
	await expect(theirs.getByRole('alert')).toContainText('belongs to a different account', {
		timeout: 20_000
	});
});

test('somebody from another server is told where to export', async ({ browser }) => {
	const teo = await signUp('Teo');
	const page = await teo.open(browser);
	await page.route('**/api/auth/me', async (route) => {
		const response = await route.fetch();
		const me = JSON.stringify(await response.json()).replace(
			/("syr_instance_url":)"[^"]*"/g,
			'$1"https://syr.example"'
		);
		await route.fulfill({ response, body: me });
	});
	await page.goto('/settings');
	await page.getByRole('button', { name: 'Export and import' }).click();
	await expect(
		page.getByText("they're on the server you signed in with, syr.example", { exact: false })
	).toBeVisible();
	await expect(page.getByRole('button', { name: 'Open syr.example' })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Export', exact: true })).toHaveCount(0);
});
