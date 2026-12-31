import { expect, test, type Page } from '@playwright/test';
import { makeServer, openDm, say, signUp } from '../lib/people';
import { row } from '../lib/ui';

async function react(page: Page, message: string, emoji: string) {
	// A row that is drawn again under a still mouse doesn't notice the mouse.
	await expect(async () => {
		await page.mouse.move(0, 0);
		await row(page, message).hover();
		await row(page, message).getByTitle('React').click({ timeout: 1_000 });
	}).toPass();
	await page.getByRole('button', { name: emoji, exact: true }).click();
}

test('reactions show live, stack up, survive a reload and can be taken back', async ({
	browser
}) => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const space = await makeServer(maren, [teo]);
	const message = await say(maren, space.channels.lounge, 'It picks up one station');
	const [a, b] = await Promise.all([
		maren.open(browser, space.url('lounge')),
		teo.open(browser, space.url('lounge'))
	]);

	await react(b, 'one station', '🔥');
	const pill = (page: Page) => row(page, 'one station').getByRole('button', { name: /^🔥, / });
	await expect(pill(a)).toHaveAccessibleName('🔥, 1 reaction');
	await expect(pill(a)).toHaveAttribute('aria-pressed', 'false');
	await expect(pill(b)).toHaveAttribute('aria-pressed', 'true');
	await expect(b.getByText('Failed')).toHaveCount(0);

	await pill(a).click();
	await expect(pill(b)).toHaveAccessibleName('🔥, 2 reactions');

	await a.reload();
	await expect(pill(a)).toHaveAccessibleName('🔥, 2 reactions');
	await expect(pill(a)).toHaveAttribute('aria-pressed', 'true');

	await pill(a).click();
	await expect(pill(a)).toHaveAccessibleName('🔥, 1 reaction');
	await expect(pill(b)).toHaveAccessibleName('🔥, 1 reaction');

	// The same person sending the same emoji many times still counts once.
	const path = `/channels/${space.channels.lounge}/messages/${message.id}/reactions`;
	await Promise.all(
		Array.from({ length: 5 }, () => maren.ok('POST', path, { kind: 'unicode', value: '📻' }))
	);
	const [seen] = await teo.ok('GET', `/channels/${space.channels.lounge}/messages`);
	expect(seen.reactions.map((r: any) => [r.value, r.count, r.me])).toEqual([
		['🔥', 1, true],
		['📻', 1, false]
	]);
});

test('reactions work in direct messages', async ({ browser }) => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const dm = await openDm(maren, teo);
	await say(maren, dm, 'Kettle is fixed');
	const page = await teo.open(browser, `/channels/@me/${dm}`);
	await react(page, 'Kettle is fixed', '🎉');
	await expect(
		row(page, 'Kettle is fixed').getByRole('button', { name: '🎉, 1 reaction' })
	).toBeVisible();
});
