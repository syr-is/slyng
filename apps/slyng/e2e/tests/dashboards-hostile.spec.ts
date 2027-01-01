import { verifyDashboardLaunch } from '@slyng/bot/dashboard';
import { expect, test, type Browser, type Frame } from '@playwright/test';
import { Permissions } from '@slyng/types';
import { around, inside, makeDashboardBot, startDashboard } from '../lib/dashboard';
import { API_URL, OTHER_WEB_URL, WEB_URL } from '../lib/env';
import { makeServer, request, signUp, type Person } from '../lib/people';

/** Teo, about to open a dashboard whose maker means him harm. */
async function trap() {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const [site, elsewhere] = await Promise.all([startDashboard(), startDashboard()]);
	const { did } = await makeDashboardBot(maren, site.url);
	const space = await makeServer(maren, [teo]);
	await maren.ok('POST', `/servers/${space.id}/bots`, { did });
	const channel = await maren.ok('POST', `/servers/${space.id}/channels`, {
		name: 'standings',
		type: 'dashboard',
		bot_did: did
	});
	const open = async (who: Person = teo) => {
		const { path } = await who.ok('POST', `/channels/${channel.id}/dashboards/open`, {
			bot_did: did,
			origin: site.origin
		});
		return path.split('#')[1] as string;
	};
	const visit = async (browser: Browser) => {
		const page = await teo.open(browser, `/channels/${space.id}/${channel.id}`);
		await page.getByRole('button', { name: 'Open', exact: true }).click();
		return { page, frame: await inside(page, site.origin) };
	};
	const stop = () => [site, elsewhere].forEach((s) => s.stop());
	return { maren, teo, site, elsewhere, did, space, channel, open, visit, stop };
}

test("a hostile dashboard can't get at the app, leave its frame or open windows", async ({
	browser
}) => {
	const t = await trap();
	const { page, frame } = await t.visit(browser);
	const address = page.url();
	const windows: string[] = [];
	page.context().on('page', (p) => windows.push(p.url()));

	const reached = await frame.evaluate(async (web) => {
		const tried: Record<string, unknown> = {};
		const attempt = async (name: string, run: () => unknown) => {
			try {
				tried[name] = (await run()) ?? 'nothing';
			} catch (err) {
				tried[name] = (err as Error).name;
			}
		};
		await attempt('top page', () => window.top!.document.title);
		await attempt('page around it', () => window.parent.document.title);
		await attempt('storage of the app', () => window.top!.localStorage.length);
		await attempt('its own storage', () => localStorage.getItem('slyng_session'));
		await attempt('its own cookies', () => document.cookie || 'nothing');
		await attempt('the API as him', async () => {
			const res = await fetch(`${web}/api/users/@me/channels`, { credentials: 'include' });
			return res.status;
		});
		await attempt('a new window', () => (window.open(`${web}/settings`) ? 'opened' : 'blocked'));
		await attempt('the top window', () => {
			window.top!.location.href = `${web}/settings`;
		});
		await attempt('the camera', () =>
			navigator.mediaDevices.getUserMedia({ video: true }).then(() => 'on')
		);
		await attempt('the microphone', () =>
			navigator.mediaDevices.getUserMedia({ audio: true }).then(() => 'on')
		);
		return tried;
	}, WEB_URL);
	expect(reached).toEqual({
		'top page': 'SecurityError',
		'page around it': 'SecurityError',
		'storage of the app': 'SecurityError',
		'its own storage': 'nothing',
		'its own cookies': 'nothing',
		// In development the answer can be read. It is the one a stranger gets.
		'the API as him': 403,
		'a new window': 'blocked',
		'the top window': 'SecurityError',
		'the camera': 'NotAllowedError',
		'the microphone': 'NotAllowedError'
	});
	await frame.evaluate(() => {
		const link = document.body.appendChild(document.createElement('a'));
		link.href = 'https://example.com/';
		link.target = '_top';
		link.click();
	});

	// Neither can it turn into another website under the same bar.
	await frame
		.evaluate((to) => {
			location.href = to;
		}, t.elsewhere.url)
		.catch(() => {});
	await page.waitForTimeout(1000);
	expect(t.elsewhere.requests).toEqual([]);
	expect(page.url()).toBe(address);
	expect(windows).toEqual([]);
	t.stop();
});

test('messages only count from the dashboard itself, and links are asked about', async ({
	browser
}) => {
	const t = await trap();
	const { page, frame } = await t.visit(browser);
	const statements: string[] = [];
	page.on('request', (r) => {
		if (r.url().endsWith('/dashboards/statement')) statements.push(r.postDataJSON().nonce);
	});
	const outer = page.frames().find((f) => f.url().includes('/api/dashboards/frame/'))!;

	// From the app's window, from the page around it, and from a frame the dashboard made itself.
	const hello = { type: 'slyng.dashboard.hello', versions: ['0.1'], nonce: 'forged-nonce' };
	await page.evaluate((hello) => {
		document.querySelector('iframe')!.contentWindow!.postMessage(hello, '*');
	}, hello);
	await outer.evaluate((hello) => window.postMessage(hello, '*'), hello);
	await frame.evaluate((hello) => {
		const nested = document.body.appendChild(document.createElement('iframe'));
		nested.srcdoc = `<script>top.frames[0].postMessage(${JSON.stringify(hello)}, '*')</script>`;
	}, hello);
	// The app's own page doesn't take "closed" from the dashboard either.
	await frame.evaluate(() => window.top!.postMessage({ type: 'slyng.dashboard.closed' }, '*'));
	await frame.evaluate(() => (window as any).hello('honest-nonce'));
	await expect.poll(() => statements).toContain('honest-nonce');
	await page.waitForTimeout(500);
	expect(statements).toEqual(['honest-nonce']);
	await expect(page.locator('iframe[title="Scores"]')).toBeVisible();

	const link = (url: string) =>
		frame.evaluate((url) => (window as any).ask('link.open', { url }), url);
	for (const bad of ['javascript:alert(1)', 'http://plain.example/', 'nonsense']) {
		expect(await link(bad)).toMatchObject({ error: 'invalid_link' });
	}
	const answer = link('https://пример.example/path?q=1');
	const question = around(page).getByRole('dialog');
	await expect(question).toContainText('https://xn--e1afmkfd.example/path?q=1');
	await page.keyboard.press('Escape');
	expect(await answer).toMatchObject({ error: 'refused' });
	expect(await link('https://again.example/')).toMatchObject({ error: 'too_soon' });

	// Too long, malformed, or too many at once.
	const heard = () => frame.evaluate(() => (window as any).heard.map((m: any) => m.error));
	await frame.evaluate(() => (window as any).hello('n'));
	await frame.evaluate(() => (window as any).hello('good-nonce', ['7.0']));
	await expect
		.poll(heard)
		.toEqual(expect.arrayContaining(['invalid_message', 'unsupported_version']));
	await frame.evaluate(() => {
		for (let i = 0; i < 200; i++) (window as any).hello(`flood-nonce-${i}`, ['7.0']);
	});
	await expect.poll(heard).toContain('too_many_messages');
	expect((await heard()).filter((e: string) => e === 'unsupported_version').length).toBeLessThan(
		22
	);
	t.stop();
});

test('a dashboard that never says hello is not shown', async ({ browser }) => {
	const t = await trap();
	await t.maren.ok('PATCH', `/bots/${t.did}`, {
		dashboard: { name: 'Scores', url: `${t.site.origin}/silent`, surfaces: ['channel'] }
	});
	const page = await t.teo.open(browser, `/channels/${t.space.id}/${t.channel.id}`);
	await page.getByRole('button', { name: 'Open', exact: true }).click();
	await expect(around(page).locator('iframe')).toHaveCSS('visibility', 'hidden');
	await expect(around(page).getByText("The dashboard didn't answer")).toBeVisible({
		timeout: 15_000
	});
	await expect(around(page).locator('iframe')).toHaveCount(0);
	t.stop();
});

test('tickets work once, and statements only for the right dashboard, person and time', async () => {
	const t = await trap();
	const trade = (ticket: string) => request('POST', '/dashboards/session', { ticket });
	const ticket = await t.open();
	const both = await Promise.all([trade(ticket), trade(ticket)]);
	expect(both.map((r) => r.status).sort()).toEqual([200, 401]);
	expect(await trade(ticket)).toMatchObject({ status: 401, body: { code: 'expired' } });
	const { grant } = both.find((r) => r.status === 200)!.body;
	// Neither of them is a session.
	for (const token of [grant, ticket]) {
		expect((await request('GET', '/users/@me/channels', undefined, token)).status).toBe(403);
	}

	const state = (nonce = 'nonce-12345') =>
		request('POST', '/dashboards/statement', { grant, nonce });
	const { body: launch } = await state();
	const expected = { site: WEB_URL, audience: t.site.origin, bot: t.did, nonce: 'nonce-12345' };
	expect(Date.parse(launch.expires_at) - Date.parse(launch.issued_at)).toBe(300_000);
	await verifyDashboardLaunch(launch, expected);
	const other = await makeDashboardBot(t.maren, t.elsewhere.url);
	for (const [change, code] of [
		[{ bot: other.did }, 'wrong_bot'],
		[{ audience: t.elsewhere.origin }, 'wrong_audience'],
		[{ nonce: 'nonce-54321' }, 'wrong_nonce'],
		[{ site: OTHER_WEB_URL }, 'wrong_site']
	] as const) {
		await expect(verifyDashboardLaunch(launch, { ...expected, ...change })).rejects.toMatchObject({
			code
		});
	}
	const late = Date.now() + 301_000;
	const now = Date.now;
	Date.now = () => late;
	await expect(verifyDashboardLaunch(launch, expected)).rejects.toMatchObject({ code: 'expired' });
	Date.now = now;

	// Someone who lost access, a stranger, and someone who signed out.
	const stranger = await signUp('Stranger');
	const asked = { bot_did: t.did, origin: t.site.origin };
	const path = `/channels/${t.channel.id}/dashboards/open`;
	expect((await stranger.call('POST', path, asked)).status).toBe(403);
	expect((await t.teo.call('POST', path, { ...asked, bot_did: other.did })).status).toBe(403);
	expect((await t.teo.call('POST', path, { ...asked, origin: t.elsewhere.origin })).status).toBe(
		409
	);
	await t.maren.ok('PUT', `/servers/${t.space.id}/overrides`, {
		scope_type: 'channel',
		scope_id: t.channel.id,
		target_type: 'user',
		target_id: t.teo.did,
		allow: '0',
		deny: Permissions.READ_MESSAGES.toString()
	});
	expect((await state()).status).toBe(403);
	t.stop();
});

test('signing out ends an open dashboard', async () => {
	const t = await trap();
	const { body } = await request('POST', '/dashboards/session', { ticket: await t.open() });
	const state = () =>
		request('POST', '/dashboards/statement', { grant: body.grant, nonce: 'nonce-12345' });
	expect((await state()).status).toBe(200);
	await t.teo.ok('POST', '/auth/logout');
	expect(await state()).toMatchObject({ status: 401, body: { code: 'expired' } });
	t.stop();
});

test('the page around a dashboard tells the desktop and phone apps what to do', async ({
	page
}) => {
	const t = await trap();
	// Their windows and sheets catch these on the way, and the page stays.
	const left: string[] = [];
	await page.context().route(/dashboards\/closed$|example\.org/, (route) => {
		left.push(route.request().url());
		return route.fulfill({ status: 204 });
	});
	const show = async (how: string) => {
		const path = `/api/dashboards/frame/${encodeURIComponent(t.did)}`;
		await page.goto('about:blank');
		await page.goto(`${WEB_URL}${path}?in=${how}#${await t.open()}`);
		await expect(page.locator('iframe')).not.toHaveClass('waiting');
		return page.frames().find((f) => f.url().startsWith(t.site.origin))!;
	};
	const openLink = async (inside: Frame) => {
		const asked = inside.evaluate(() =>
			(window as any).ask('link.open', { url: 'https://example.org/board' })
		);
		await page.getByRole('dialog').getByRole('button', { name: 'Open' }).click();
		expect(await asked).toMatchObject({ value: true });
	};

	// A window has the page's own button. A link asks for a new window.
	let inside = await show('window&mode=dark');
	expect(await inside.evaluate(() => (window as any).init.theme.mode)).toBe('dark');
	await openLink(inside);
	await expect.poll(() => left).toEqual(['https://example.org/board']);
	expect(new URL(page.url()).origin).toBe(WEB_URL);
	await page.getByRole('button', { name: 'Close' }).click();
	await expect.poll(() => left.slice(1)).toEqual([`${WEB_URL}/dashboards/closed`]);

	// A sheet has a button of its own, and nowhere to open a window.
	left.length = 0;
	inside = await show('sheet&mode=light');
	expect(await inside.evaluate(() => (window as any).init.theme.mode)).toBe('light');
	await expect(page.getByRole('button', { name: 'Reload' })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Close' })).toBeHidden();
	await openLink(inside);
	await expect.poll(() => left).toEqual(['https://example.org/board']);
	await inside.evaluate(() => (window as any).port.postMessage({ type: 'close' }));
	await expect.poll(() => left.slice(1)).toEqual([`${WEB_URL}/dashboards/closed`]);
	t.stop();
});

test('the page around a dashboard frames only what is registered, whatever the address says', async () => {
	const t = await trap();
	const policy = async (path: string) => {
		const res = await fetch(`${API_URL}/api/dashboards/frame/${path}`);
		return { status: res.status, csp: res.headers.get('content-security-policy')! };
	};
	const real = await policy(encodeURIComponent(t.did));
	expect(real.csp).toContain(`frame-src ${t.site.origin};`);
	expect(real.csp).toContain("frame-ancestors 'self'");
	const tricks = [
		`${encodeURIComponent(t.did)}?origin=https://evil.example&site=https://evil.example`,
		`${encodeURIComponent(t.did)}%0d%0aX-Evil:%20yes`,
		`${encodeURIComponent(`${t.did}; frame-src https://evil.example`)}`,
		'https%3A%2F%2Fevil.example'
	];
	for (const trick of tricks) {
		const { csp } = await policy(trick);
		expect(csp).not.toContain('evil');
		expect(csp.match(/frame-src [^;]*/)![0]).toMatch(
			trick === tricks[0] ? `frame-src ${t.site.origin}` : "frame-src 'none'"
		);
	}

	const save = async (url: string) =>
		(
			await t.maren.call('PATCH', `/bots/${t.did}`, {
				dashboard: { name: 'Scores', url, surfaces: ['channel'] }
			})
		).status;
	for (const url of [
		`${WEB_URL}/slyng`,
		'http://plain.example/',
		'https://*/',
		'https://a.example;script-src/',
		'https://name:word@a.example/',
		'javascript:alert(1)'
	]) {
		expect(await save(url), url).toBe(400);
	}
	expect(await save('https://a.example/slyng')).toBe(200);
	t.stop();
});
