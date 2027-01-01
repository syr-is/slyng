import { spawn } from 'node:child_process';
import { copyFileSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { around, makeDashboardBot } from '../lib/dashboard';
import { WEB_URL } from '../lib/env';
import { makeServer, signUp } from '../lib/people';

const example = fileURLToPath(new URL('../../../../examples/dashboard', import.meta.url));

async function freePort(): Promise<number> {
	const server = createServer().listen(0, '127.0.0.1');
	await new Promise((ready) => server.once('listening', ready));
	const { port } = server.address() as AddressInfo;
	await new Promise((closed) => server.close(closed));
	return port;
}

test('the example counts clicks, and says hello by name once it may', async ({ browser }, info) => {
	const maren = await signUp('Maren');
	const port = await freePort();
	const origin = `http://127.0.0.1:${port}`;
	const { did } = await makeDashboardBot(maren, `${origin}/slyng`);
	const space = await makeServer(maren);
	await maren.ok('POST', `/servers/${space.id}/bots`, { did });
	const channel = await maren.ok('POST', `/servers/${space.id}/channels`, {
		name: 'clicks',
		type: 'dashboard',
		bot_did: did
	});

	// In here it finds the @slyng/bot of this repository. Its package.json stays
	// behind, which would make pnpm take it for a package here.
	const dir = info.outputPath('dashboard');
	mkdirSync(dir, { recursive: true });
	for (const file of ['server.js', 'slyng-dashboard.js', 'page.html', 'page.js']) {
		copyFileSync(join(example, file), join(dir, file));
	}
	const env = { ...process.env, SITE: WEB_URL, ORIGIN: origin, BOT_ID: did, PORT: String(port) };
	const child = spawn(process.execPath, ['server.js'], { cwd: dir, env });
	let output = '';
	child.stdout.on('data', (text) => (output += text));
	child.stderr.on('data', (text) => (output += text));
	try {
		await expect.poll(() => output).toContain('Dashboard on');
		const page = await maren.open(browser, `/channels/${space.id}/${channel.id}`);
		const inner = around(page).frameLocator('iframe');
		await page.getByRole('button', { name: 'Open', exact: true }).click();
		await expect(inner.getByRole('heading')).toHaveText('Hello, whoever you are');
		await inner.getByRole('button', { name: 'Click' }).click();
		await expect(inner.locator('#count')).toHaveText('1');

		// It knows them by the ID that only it has.
		await around(page).getByRole('button', { name: 'Reload' }).click();
		await expect(inner.locator('#count')).toHaveText('1');
		await inner.getByRole('button', { name: 'Tell it who I am' }).click();
		await around(page).getByRole('button', { name: 'Share', exact: true }).click();
		await expect(inner.getByRole('heading')).toHaveText('Hello, Maren');

		// Somebody changes the channel meanwhile.
		await maren.ok('PATCH', `/channels/${channel.id}`, { topic: 'For everyone' });
		await expect(page.getByText('For everyone')).toBeVisible();
		await expect(page.getByRole('button', { name: 'Open', exact: true })).toHaveCount(0);
		await expect(inner.getByRole('heading')).toHaveText('Hello, Maren');

		// Outside the app it does nothing.
		const alone = await page.context().newPage();
		await alone.goto(`${origin}/slyng?site=${encodeURIComponent(WEB_URL)}`);
		await expect(alone.getByRole('button', { name: 'Click' })).toBeDisabled();
	} finally {
		child.kill('SIGTERM');
	}
});
