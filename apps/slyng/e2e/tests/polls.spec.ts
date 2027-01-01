import { expect, test, type Page } from '@playwright/test';
import { makeServer, openDm, signUp } from '../lib/people';

const ask = {
	question: 'Which night suits you?',
	options: ['Tuesday', 'Thursday'],
	multiple: false,
	anonymous: false,
	hours: 24
};
const option = (page: Page, name: string) =>
	page
		.getByRole('region', { name: /^Poll: / })
		.getByRole('button', { name: new RegExp(`^${name}`) });

test('a poll is posted, voted on live, and ended', async ({ browser }) => {
	const [maren, teo, wick] = await Promise.all([signUp('Maren'), signUp('Teo'), signUp('Wick')]);
	const space = await makeServer(maren, [teo, wick]);
	const [a, b] = await Promise.all([
		maren.open(browser, space.url('lounge')),
		teo.open(browser, space.url('lounge'))
	]);

	await a.getByTitle('Create a poll').click();
	await a.getByLabel('Question').fill(ask.question);
	await a.getByLabel('Option 1').fill('Tuesday');
	await a.getByRole('button', { name: 'Post poll' }).click();
	await expect(a.getByText('Fill this in or remove it')).toBeVisible();
	await a.getByLabel('Option 2').fill('Thursday');
	await a.getByRole('button', { name: 'Post poll' }).click();

	await expect(b.getByText('Everyone can see who voted for what')).toBeVisible();
	await option(b, 'Tuesday').click();
	await expect(option(b, 'Tuesday')).toHaveAttribute('aria-pressed', 'true');
	await expect(a.getByText('1 person voted')).toBeVisible();
	await expect(option(a, 'Tuesday')).toHaveAttribute('aria-pressed', 'false');
	await expect(option(a, 'Tuesday')).toContainText('100%');

	// Changing your mind moves the vote rather than adding one.
	await option(b, 'Thursday').click();
	await expect(option(a, 'Thursday')).toContainText('100%');
	await expect(option(a, 'Tuesday')).toContainText('0%');
	await a.getByLabel('See who picked Thursday (1)').click();
	await expect(a.getByRole('listitem').filter({ hasText: 'Teo' })).toBeVisible();
	await a.keyboard.press('Escape');

	await b.reload();
	await expect(option(b, 'Thursday')).toHaveAttribute('aria-pressed', 'true');
	await expect(b.getByText('1 person voted')).toBeVisible();

	await expect(b.getByRole('button', { name: 'End now' })).toHaveCount(0);
	await a.getByRole('button', { name: 'End now' }).click();
	await expect(b.getByText(/Ended/)).toBeVisible();
	await expect(option(b, 'Tuesday')).toBeDisabled();
});

test('an anonymous poll says so and never gives names away', async ({ browser }) => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const space = await makeServer(maren, [teo]);
	const path = `/channels/${space.channels.lounge}/polls`;
	const poll = await maren.ok('POST', path, { ...ask, anonymous: true, multiple: true });
	const page = await teo.open(browser, space.url('lounge'));
	await expect(page.getByText('Votes are anonymous')).toBeVisible();
	await option(page, 'Tuesday').click();
	await option(page, 'Thursday').click();
	await expect(option(page, 'Thursday')).toHaveAttribute('aria-pressed', 'true');
	await expect(option(page, 'Tuesday')).toHaveAttribute('aria-pressed', 'true');

	expect((await maren.call('GET', `${path}/${poll.id}/voters?option=1`)).status).toBe(403);
	const seen = await maren.ok('GET', `/channels/${space.channels.lounge}/messages`);
	expect(seen[0].poll_results).toEqual({
		counts: [
			{ option: '1', count: 1 },
			{ option: '2', count: 1 }
		],
		voters: 1
	});
	expect(seen[0].poll_mine).toEqual([]);
	expect(JSON.stringify(seen)).not.toContain(teo.did);
});

test('the rules hold when the API is called directly', async () => {
	const [maren, teo, wick] = await Promise.all([signUp('Maren'), signUp('Teo'), signUp('Wick')]);
	const space = await makeServer(maren, [teo]);
	const path = `/channels/${space.channels.lounge}/polls`;
	const poll = await teo.ok('POST', path, ask);
	const vote = (who: typeof teo, options: string[]) =>
		who.call('PUT', `${path}/${poll.id}/vote`, { options });

	expect((await vote(teo, ['1', '2'])).status).toBe(400);
	expect((await vote(teo, ['9'])).status).toBe(400);
	expect((await vote(wick, ['1'])).status).toBe(403);
	const votes = await Promise.all([1, 2, 1, 2, 1].map((o) => vote(teo, [String(o)])));
	expect(votes.map((v) => v.status)).toEqual([200, 200, 200, 200, 200]);
	const [seen] = await maren.ok('GET', `/channels/${space.channels.lounge}/messages`);
	expect(seen.poll_results.voters).toBe(1);
	const edit = `/channels/${space.channels.lounge}/messages/${poll.id}`;
	expect((await teo.call('PATCH', edit, { content: 'Which day?' })).status).toBe(400);

	// Creating polls is a permission of its own.
	const everyone = (await maren.ok('GET', `/servers/${space.id}/roles`)).find(
		(r: any) => r.is_default
	);
	await maren.ok('PATCH', `/roles/${everyone.id}`, {
		permissions: (BigInt(everyone.permissions) & ~(1n << 8n)).toString()
	});
	expect((await teo.call('POST', path, ask)).status).toBe(403);

	const dm = await openDm(maren, teo);
	expect((await maren.call('POST', `/channels/${dm}/polls`, ask)).status).toBe(400);
});
