import { spawn } from 'node:child_process';
import { copyFileSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { WEB_URL } from '../lib/env';
import { makeServer, signUp, type Person } from '../lib/people';
import { confirmPassword } from '../lib/ui';

const example = fileURLToPath(new URL('../../../../examples/sign-in/server.js', import.meta.url));

async function freePort(): Promise<number> {
	const server = createServer().listen(0, '127.0.0.1');
	await new Promise((ready) => server.once('listening', ready));
	const { port } = server.address() as AddressInfo;
	await new Promise((closed) => server.close(closed));
	return port;
}

/** A bot, and the example website, which uses the library openid-client. */
async function startWebsite(owner: Person, info: TestInfo, scope: string) {
	const origin = `http://localhost:${await freePort()}`;
	const { bot } = await owner.ok('POST', '/bots', {
		username: `web_${crypto.randomUUID().slice(0, 8)}`,
		display_name: 'Book Shelf'
	});
	const path = `/bots/${encodeURIComponent(bot.did)}/website`;
	await owner.ok('PUT', path, {
		redirect_uris: [`${origin}/signed-in`, 'http://127.0.0.1/back'],
		client_type: 'confidential',
		backchannel_logout_uri: `${origin}/signed-out`
	});
	const { secret } = await owner.ok('POST', `${path}/secrets`, owner.sure);
	// From in here it finds the packages of this repository.
	const dir = info.outputPath('website');
	mkdirSync(dir, { recursive: true });
	copyFileSync(example, join(dir, 'server.js'));
	const child = spawn(process.execPath, ['server.js'], {
		cwd: dir,
		env: {
			...process.env,
			SITE: WEB_URL,
			ORIGIN: origin,
			CLIENT_ID: bot.did,
			CLIENT_SECRET: secret,
			SCOPE: scope,
			PORT: new URL(origin).port
		}
	});
	let output = '';
	child.stdout.on('data', (text) => (output += text));
	child.stderr.on('data', (text) => (output += text));
	await expect.poll(() => output).toContain('Website on');
	return { origin, did: bot.did as string, path, stop: () => child.kill('SIGTERM') };
}
const signInLink = (page: Page) => page.getByRole('link', { name: 'Sign in with Slyng' });

test('a website knows someone again, until they remove it', async ({ browser }, info) => {
	const [maren, ines] = [await signUp('Maren'), await signUp('Ines')];
	const website = await startWebsite(maren, info, 'openid');
	try {
		// Not signed in to Slyng, so that comes first.
		const context = await browser.newContext({
			baseURL: WEB_URL,
			viewport: { width: 360, height: 740 },
			colorScheme: 'dark'
		});
		const page = await context.newPage();
		await page.goto(website.origin);
		await signInLink(page).click();
		await page.getByRole('button', { name: 'Local account' }).click();
		await page.getByLabel('Username').fill(ines.username);
		await page.getByLabel('Password').fill(ines.password);
		await page.getByRole('button', { name: 'Sign in', exact: true }).last().click();

		const screen = page.getByTestId('permission-screen');
		await expect(screen).toContainText('Sign in to Book Shelf?');
		await expect(screen).toContainText(website.origin);
		await expect(screen).toContainText(`Made by ${maren.username}@localhost`);
		await expect(screen).toContainText("doesn't learn who you are");
		await expect(page.getByText(`You use Slyng as Ines (${ines.username}@`)).toBeVisible();
		await page.screenshot({ path: info.outputPath('ask.png'), fullPage: true });
		await screen.getByRole('button', { name: 'Refuse' }).click();
		await expect(page.getByRole('heading', { level: 1 })).toHaveText("That didn't work");

		await page.goto(website.origin);
		await signInLink(page).click();
		await screen.getByRole('button', { name: 'Continue' }).click();
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Hello, whoever you are');
		const account = await page.locator('#account').textContent();
		expect(account).toMatch(/^pid_/);

		// The second time nobody asks, and it is the same account.
		await page.getByRole('button', { name: 'Sign out' }).click();
		await signInLink(page).click();
		await expect(page.locator('#account')).toHaveText(account!);

		const settings = await context.newPage();
		await settings.goto('/settings?tab=connections');
		const entry = settings.getByTestId('connection');
		await expect(entry).toContainText('Book Shelf');
		await expect(entry).toContainText(website.origin);
		await entry.getByRole('button', { name: 'Remove Book Shelf' }).click();
		await settings.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
		await expect(entry).toHaveCount(0);

		// The site has told the website, which signed them out.
		await expect(async () => {
			await page.goto(website.origin);
			await expect(signInLink(page)).toBeVisible({ timeout: 500 });
		}).toPass();
		await signInLink(page).click();
		await expect(screen).toBeVisible();
	} finally {
		website.stop();
	}
});

test('a website learns the server someone picks, and nothing else', async ({ browser }, info) => {
	const ines = await signUp('Ines');
	const website = await startWebsite(ines, info, 'openid slyng.server');
	try {
		const page = await ines.open(browser, '/channels/@me');
		await page.goto(website.origin);
		await signInLink(page).click();
		await expect(page.getByText("but you aren't in one where its bot is too")).toBeVisible();
		await page.getByRole('button', { name: 'Back to the website' }).click();
		await expect(page.getByRole('heading', { level: 1 })).toHaveText("That didn't work");

		const space = await makeServer(ines);
		await ines.ok('POST', `/servers/${space.id}/bots`, { did: website.did });
		await page.goto(website.origin);
		await signInLink(page).click();
		const screen = page.getByTestId('permission-screen');
		await expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
		await screen.getByLabel('Server').selectOption({ label: 'Tuesday Repair Club' });
		await screen.getByRole('button', { name: 'Continue' }).click();
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Hello, Ines');
		await expect(page.locator('body')).not.toContainText('did:syr');
	} finally {
		website.stop();
	}
});

test('a wrong link leads nowhere, and only the own page can say yes', async ({ page }, info) => {
	const ines = await signUp('Ines');
	const website = await startWebsite(ines, info, 'openid');
	website.stop();
	const query = (redirect_uri: string) =>
		new URLSearchParams({
			response_type: 'code',
			client_id: website.did,
			redirect_uri,
			scope: 'openid',
			state: 'state-0123456789',
			nonce: 'nonce-0123456789',
			code_challenge: 'a'.repeat(43),
			code_challenge_method: 'S256'
		}).toString();

	const wrong = await page.goto(`${WEB_URL}/oauth/authorize?${query('https://evil.example/')}`);
	expect(wrong!.status()).toBe(400);
	expect(wrong!.headers()['content-security-policy']).toContain("frame-ancestors 'none'");
	expect(page.url()).toContain(WEB_URL);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText("This sign-in doesn't work");

	const q = query(`${website.origin}/signed-in`);
	const answer = { query: q, did: ines.did, answer: { servers: null, days: null } };
	const from = (path: string, body: object, origin?: string) =>
		fetch(`${WEB_URL}/api/sign-in/${path}`, {
			method: 'POST',
			headers: {
				'content-type': 'application/json',
				cookie: `slyng_session=${ines.token}`,
				...(origin ? { origin } : {})
			},
			body: JSON.stringify(body)
		});
	for (const origin of [undefined, website.origin, 'null', 'tauri://localhost']) {
		expect((await from('answer', answer, origin)).status).toBe(403);
		expect((await from('ask', { query: q }, origin)).status).toBe(403);
	}
	expect(await ines.ok('GET', '/connections')).toEqual([]);
	expect((await from('answer', answer, WEB_URL)).status).toBe(200);
	expect(await ines.ok('GET', '/connections')).toHaveLength(1);

	// Pages without a server may use these, and never with a cookie.
	for (const path of ['.well-known/openid-configuration', 'oauth/jwks.json']) {
		const res = await fetch(`${WEB_URL}/${path}`, { headers: { origin: website.origin } });
		expect(res.headers.get('access-control-allow-origin')).toBe('*');
		expect(res.headers.get('access-control-allow-credentials')).toBeNull();
	}
	const refused = await fetch(`${WEB_URL}/oauth/token`, {
		method: 'POST',
		body: new URLSearchParams({ grant_type: 'authorization_code', client_id: website.did })
	});
	expect(refused.status).toBe(401);
	expect(refused.headers.get('www-authenticate')).toContain('Basic');
	expect(await refused.json()).toMatchObject({ error: 'invalid_client' });
});

test('the page of a bot registers a website', async ({ browser }, info) => {
	const maren = await signUp('Maren');
	const { bot } = await maren.ok('POST', '/bots', {
		username: `web_${crypto.randomUUID().slice(0, 8)}`,
		display_name: 'Book Shelf'
	});
	const page = await maren.open(browser, `/developers/${encodeURIComponent(bot.did)}?tab=sign-in`);
	const addresses = page.getByLabel('Where people come back to');
	await addresses.fill('http://shelf.example/back');
	await page.getByRole('button', { name: 'Save' }).click();
	await expect(page.getByText('it has to start with https://')).toBeVisible();
	await addresses.fill('https://shelf.example/back\nhttps://shelf.example/other');
	await page.getByRole('button', { name: 'Save' }).click();
	await page.getByRole('button', { name: 'Make a secret' }).click();
	await confirmPassword(page, maren.password);
	const dialog = page.getByRole('dialog');
	await expect(dialog).toContainText('Website secret');
	await page.screenshot({ path: info.outputPath('secret.png') });
	await dialog.getByRole('checkbox').check();
	await dialog.getByRole('button', { name: 'Continue' }).click();
	await expect(page.getByText('Secret 1')).toBeVisible();
	await page.screenshot({ path: info.outputPath('website.png'), fullPage: true });

	await page.getByRole('button', { name: 'Delete secret 1' }).click();
	await dialog.getByRole('button', { name: 'Delete' }).click();
	await expect(page.getByText('Secret 1')).toHaveCount(0);
	await page.getByRole('button', { name: 'Remove website' }).click();
	await dialog.getByRole('button', { name: 'Remove' }).click();
	await expect(page.getByRole('button', { name: 'Remove website' })).toHaveCount(0);
	await expect(addresses).toHaveValue('');
});
