import { expect, test } from '@playwright/test';
import { makeServer, openDm, say, signUp } from '../lib/people';
import { pushService } from '../lib/push';

test('mentions and direct messages notify, without the text unless asked', async ({ browser }) => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const space = await makeServer(teo, [maren]);
	const { lounge } = space.channels;
	const dm = await openDm(teo, maren);
	const push = await pushService();

	const page = await maren.open(browser, '/login');
	await push.useIn(page);
	await page.goto('/settings');
	await page.getByRole('button', { name: 'Notifications' }).click();
	const device = page.getByRole('checkbox', { name: /^Notify me on this device/ });
	await device.click();
	await expect(device).toBeChecked();
	await page.screenshot({ path: test.info().outputPath('settings.png') });

	await say(teo, lounge, 'nothing to see');
	await say(teo, lounge, `<@${maren.did}> the secret is out`);
	await expect.poll(() => push.received).toHaveLength(1);
	expect(push.received[0]).toMatchObject({
		title: 'Teo mentioned you',
		body: '#lounge in Tuesday Repair Club'
	});
	await say(teo, dm, 'another secret');
	await expect.poll(() => push.received).toHaveLength(2);
	expect(push.received[1].title).toBe('Teo sent you a message');
	expect(JSON.stringify(push.received)).not.toContain('secret');

	await page.getByRole('checkbox', { name: /^Show message text/ }).click();
	await expect(page.getByRole('checkbox', { name: /^Show message text/ })).toBeChecked();
	await say(teo, dm, 'bring the saw');
	await expect.poll(() => push.received).toHaveLength(3);
	expect(push.received[2].body).toBe('bring the saw');

	// Signing out ends it for this browser.
	await maren.ok('POST', '/auth/logout', {});
	await say(teo, dm, 'anyone there?');
	await page.waitForTimeout(1000);
	expect(push.received).toHaveLength(3);
	push.close();
});

test('servers, channels and conversations can be muted', async ({ browser }) => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const space = await makeServer(teo, [maren], [{ name: 'lounge' }, { name: 'tools' }]);
	const { lounge, tools } = space.channels;
	const dm = await openDm(teo, maren);
	const push = await pushService();
	await maren.ok('POST', '/notifications/push', push.subscription);
	const titles = () => push.received.map((m) => m.title);

	const page = await maren.open(browser, space.url('lounge'));
	const header = page.getByRole('button', { name: 'Tuesday Repair Club' });
	const pick = async (level: string) => {
		await page.getByRole('menuitem', { name: 'Notifications' }).click();
		await page.getByRole('menuitemradio', { name: level }).click();
	};
	await header.click();
	await pick('Nothing');
	await expect(page.getByLabel('Muted')).toHaveCount(3);
	const toolsRow = page.locator('.group', { has: page.getByRole('link', { name: 'tools' }) });
	await toolsRow.hover();
	await toolsRow.getByRole('button', { name: 'Channel options' }).click();
	await pick('Every message');
	await expect(page.getByLabel('Muted')).toHaveCount(2);

	await say(teo, lounge, `<@${maren.did}> muted`);
	await say(teo, tools, 'who has the drill?');
	await expect.poll(titles).toEqual(['Teo in #tools']);

	await page.goto(`/channels/@me/${dm}`);
	await page.getByRole('button', { name: 'Mute this conversation' }).click();
	await expect(page.getByRole('button', { name: 'Turn notifications on' })).toBeVisible();
	await say(teo, dm, 'hello?');
	await say(teo, tools, 'found it');
	await expect.poll(titles).toEqual(['Teo in #tools', 'Teo in #tools']);

	// Losing the channel, or blocking someone, beats any setting.
	const left = await maren.call('DELETE', `/servers/${space.id}/members/@me`);
	expect(left.status).toBeLessThan(300);
	await say(teo, tools, 'gone');
	await page.waitForTimeout(1000);
	expect(push.received).toHaveLength(2);
	push.close();
});

test('blocked people and dead subscriptions send nothing', async () => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const { lounge } = (await makeServer(teo, [maren])).channels;
	const push = await pushService();
	await maren.ok('POST', '/notifications/push', push.subscription);

	await maren.ok('POST', '/users/@me/blocklist', { user_id: teo.did });
	await say(teo, lounge, `<@${maren.did}> hey`);
	await new Promise((done) => setTimeout(done, 1000));
	expect(push.received).toHaveLength(0);
	await maren.ok('DELETE', `/users/@me/blocklist/${encodeURIComponent(teo.did)}`);

	push.gone();
	await say(teo, lounge, `<@${maren.did}> one`);
	await expect.poll(() => push.received).toHaveLength(1);
	await new Promise((done) => setTimeout(done, 500));
	await say(teo, lounge, `<@${maren.did}> two`);
	await new Promise((done) => setTimeout(done, 1000));
	expect(push.received).toHaveLength(1);

	// The server must not be talked into calling just any address.
	for (const endpoint of ['http://169.254.169.254/latest', 'http://slyng-surrealdb:8000/sql']) {
		const res = await maren.call('POST', '/notifications/push', { ...push.subscription, endpoint });
		expect(res.status).toBe(400);
	}
	push.close();
});

test('the service worker shows a notification only when the app is not in view', async ({
	browser
}) => {
	const maren = await signUp('Maren');
	const page = await maren.open(browser, '/settings');
	const context = page.context();
	await context.grantPermissions(['notifications']);
	const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
	await page.evaluate(() => navigator.serviceWorker.ready.then(() => null));

	// Headless Chromium has nowhere to show notifications, so note what is asked for.
	await worker.evaluate(() => {
		const scope = self as unknown as {
			shown: string[];
			registration: { showNotification: unknown };
		};
		scope.shown = [];
		scope.registration.showNotification = async (title: string, options: { body: string }) => {
			scope.shown.push(`${title} / ${options.body}`);
		};
	});
	const shown = () => worker.evaluate(() => (self as unknown as { shown: string[] }).shown);

	const cdp = await context.newCDPSession(page);
	const found = new Promise<string>((done) =>
		cdp.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => {
			if (registrations[0]) done(registrations[0].registrationId);
		})
	);
	await cdp.send('ServiceWorker.enable');
	const registrationId = await found;
	const origin = new URL(page.url()).origin;
	const deliver = (title: string) =>
		cdp.send('ServiceWorker.deliverPushMessage', {
			origin,
			registrationId,
			data: JSON.stringify({ title, body: '#lounge', tag: 'channel:a', url: '/' })
		});

	await page.bringToFront();
	await deliver('While looking');
	await page.waitForTimeout(500);
	expect(await shown()).toEqual([]);

	await page.goto('about:blank');
	await deliver('While away');
	await expect.poll(shown).toEqual(['While away / #lounge']);
});
