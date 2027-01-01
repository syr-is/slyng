import { newBotKey } from '@slyng/bot';
import { expect, test } from '@playwright/test';
import { WEB_URL } from '../lib/env';
import { makeServer, signUp } from '../lib/people';
import { isMissing, startPython as start, stopPython } from '../lib/python';
import { row, send } from '../lib/ui';

test.skip(isMissing(), 'Needs the .venv from packages/py/slyng-bot');
test.afterEach(stopPython);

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
