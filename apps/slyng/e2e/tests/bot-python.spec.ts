import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { newBotKey } from '@slyng/bot';
import { expect, test } from '@playwright/test';
import { BOT_PORT, WEB_URL } from '../lib/env';
import { makeServer, signUp, type Person } from '../lib/people';
import { row, send } from '../lib/ui';

const at = (path: string) => fileURLToPath(new URL(`../../../../${path}`, import.meta.url));
const python = at('packages/py/slyng-bot/.venv/bin/python');
test.skip(!existsSync(python) && !process.env.CI, 'Needs the .venv from packages/py/slyng-bot');

const running: ChildProcess[] = [];
test.afterEach(() => running.splice(0).forEach((child) => child.kill()));

/** Makes the bot account, adds it and starts the program. */
async function start(owner: Person, server: string, script: string, name: string, env = {}) {
	const username = `python_${crypto.randomUUID().slice(0, 8)}`;
	const { bot, token } = await owner.ok('POST', '/bots', { username, display_name: name });
	await owner.ok('POST', `/servers/${server}/bots`, { did: bot.did });
	const child = spawn(python, [at(script)], {
		// The example keeps its grants in the folder it runs in.
		cwd: test.info().outputPath(),
		env: { ...process.env, SLYNG_URL: `http://localhost:${BOT_PORT}`, SLYNG_TOKEN: token, ...env }
	});
	running.push(child);
	const said = { text: '' };
	for (const from of [child.stdout, child.stderr]) {
		from.setEncoding('utf8').on('data', (text: string) => (said.text += text));
	}
	await expect.poll(() => said.text, { timeout: 20_000 }).toContain('ready');
	return said;
}

test('a bot in Python writes, edits, reacts and attaches files', async ({ browser }) => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const space = await makeServer(maren, [teo]);
	const said = await start(maren, space.id, 'apps/slyng/e2e/lib/python-bot.py', 'Helper');
	const page = await teo.open(browser, space.url('lounge'));
	await send(page, '!ping');
	const pong = row(page, 'Pong!');
	await expect(pong).toContainText('Took no time');
	await expect(pong).toContainText('proof.txt');
	await expect(page.locator('[data-message-id]').first()).toContainText('👍');
	await expect.poll(() => said.text).toMatch(/refused \w+, latest Pong!/);
});

test('the Python example answers commands, and writes for who allows it', async ({ browser }) => {
	const [maren, ines] = await Promise.all([signUp('Maren'), signUp('Ines')]);
	const space = await makeServer(maren, [ines]);
	const said = await start(maren, space.id, 'examples/python-bot/bot.py', 'Dicey', {
		SLYNG_KEY: newBotKey()
	});
	const page = await ines.open(browser, space.url('lounge'));
	const command = async (name: string) => {
		await page.getByRole('textbox', { name: /^Message / }).click();
		await page.keyboard.type(`/${name}`);
		await expect(page.getByRole('option', { name: new RegExp(`/${name}`) })).toBeVisible();
		await page.keyboard.press('Enter');
	};
	await command('roll');
	await page.keyboard.press('Enter');
	const rolled = row(page, 'You rolled');
	await expect(rolled).toContainText(/You rolled [1-6] of 6/);
	await rolled.getByRole('button', { name: 'Again' }).click();
	await expect(rolled).toContainText(/You rolled [1-6] of 6/);

	await command('say');
	await page.getByLabel('text').fill('Dicey wrote this for me');
	await page.keyboard.press('Enter');
	const link = row(page, 'You have to allow this first.').getByRole('link');
	const asked = await ines.open(
		browser,
		WEB_URL + new URL((await link.getAttribute('href'))!).pathname
	);
	await asked.getByRole('button', { name: 'Allow' }).click();
	await expect(asked.getByText('can now do what you chose')).toBeVisible();
	const message = row(page, 'Dicey wrote this for me');
	await expect(message.getByTestId('through-bot')).toHaveText('through Dicey');
	expect(said.text).not.toContain('Error');
});
