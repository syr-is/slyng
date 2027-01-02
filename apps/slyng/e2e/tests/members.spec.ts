import { expect, test } from '@playwright/test';
import { makeServer, signUp, type Person } from '../lib/people';

const invite = async (owner: Person, server: string) => {
	const { code } = await owner.ok('POST', `/servers/${server}/invites`, {});
	return (person: Person) => person.ok('POST', `/invites/${code}`, {});
};

test('someone who joins is listed by name, also if the connection was down', async ({
	browser
}) => {
	const [maren, teo, ines] = await Promise.all([signUp('Maren'), signUp('Teo'), signUp('Ines')]);
	const space = await makeServer(maren);
	const join = await invite(maren, space.id);
	const page = await maren.open(browser);
	let drop = () => {};
	let online = true;
	await page.routeWebSocket(/\/ws/, (ws) => {
		if (!online) return ws.onMessage(() => void ws.close());
		ws.connectToServer();
		drop = () => void ws.close();
	});
	// The first time, their profile can't be reached.
	let refused = 0;
	await page.route(
		({ href }) => href.includes('well-known') && href.includes(ines.did.split(':')[2]),
		(route) => (refused++ ? route.continue() : route.abort())
	);
	await page.goto(space.url('lounge'));
	await expect(page.getByText('Maren', { exact: true }).first()).toBeVisible();

	await join(teo);
	await expect(page.getByText('Teo', { exact: true }).first()).toBeVisible();

	online = false;
	drop();
	await join(ines);
	online = true;
	await expect(page.getByText('Ines', { exact: true }).first()).toBeVisible({ timeout: 40_000 });
	expect(refused).toBeGreaterThan(1);
	await expect(page.getByText(/^did:/)).toHaveCount(0);
});

test('members and bans can be searched where some have no nickname or reason', async () => {
	const [maren, teo, ines] = await Promise.all([signUp('Maren'), signUp('Teo'), signUp('Ines')]);
	const space = await makeServer(maren, [teo, ines]);
	const find = async (what: string, q: string) => {
		const path = `/servers/${space.id}/${what}?q=${encodeURIComponent(q)}`;
		const { items, total } = await maren.ok('GET', path);
		expect(total).toBe(items.length);
		return items.map((one: { user_id: string }) => one.user_id);
	};
	expect(await find('members', teo.did)).toEqual([teo.did]);
	expect(await find('members', 'nobody')).toEqual([]);
	await maren.ok('POST', `/servers/${space.id}/bans`, { user_id: teo.did });
	expect(await find('bans', teo.did)).toEqual([teo.did]);
	expect(await find('bans', 'nobody')).toEqual([]);
});
