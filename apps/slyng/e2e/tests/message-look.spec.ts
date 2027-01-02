import { expect, test } from '@playwright/test';
import { makeServer, signUp, type Person } from '../lib/people';
import { row } from '../lib/ui';
import { wav } from '../lib/wav';

const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };

async function upload(who: Person, channel_id: string, name: string, type: string, body: Buffer) {
	const { upload_id, signed_url } = await who.ok('POST', '/uploads/presign', {
		filename: name,
		mime_type: type,
		size: body.length,
		channel_id
	});
	const headers = { 'content-type': type };
	expect((await fetch(signed_url, { method: 'PUT', headers, body: new Uint8Array(body) })).ok).toBe(
		true
	);
	return who.ok('PATCH', `/uploads/${upload_id}/finalize`, {});
}

test('files, sounds and replies on a phone', async ({ browser }) => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const space = await makeServer(maren, [teo]);
	const at = `/channels/${space.channels.lounge}/messages`;
	const attachments = [
		await upload(
			maren,
			space.channels.lounge,
			'route.pdf',
			'application/pdf',
			Buffer.from('a route')
		),
		await upload(maren, space.channels.lounge, 'costs.csv', 'text/csv', Buffer.from('a,b')),
		await upload(maren, space.channels.lounge, 'one.wav', 'audio/wav', wav(3)),
		await upload(maren, space.channels.lounge, 'two.wav', 'audio/wav', wav(3))
	];
	const first = await maren.ok('POST', at, { content: 'For Saturday', attachments });
	for (let i = 0; i < 25; i++) await maren.ok('POST', at, { content: `In between ${i}` });
	await teo.ok('POST', at, { content: 'Got it, thanks', reply_to: first.id });

	const page = await teo.open(browser, space.url('lounge'), phone);
	const message = page.locator(`[data-message-id="${first.id}"]`);
	const reply = row(page, 'Got it, thanks');
	await expect(reply).toBeInViewport();
	await reply.getByRole('button', { name: /Maren.*For Saturday/ }).tap();
	await expect(message).toBeInViewport();

	const one = message.getByRole('group', { name: 'Sound: one.wav' });
	const two = message.getByRole('group', { name: 'Sound: two.wav' });
	await expect(one).toContainText('0:03');
	await one.getByRole('button', { name: 'Play' }).tap();
	await expect(one.getByRole('button', { name: 'Pause' })).toBeVisible();
	await two.getByRole('button', { name: 'Play' }).tap();
	await expect(two.getByRole('button', { name: 'Pause' })).toBeVisible();
	await expect(one.getByRole('button', { name: 'Play' })).toBeVisible();

	const names: string[] = [];
	page.on('download', (file) => names.push(file.suggestedFilename()));
	await message.getByRole('button', { name: 'Download all 2' }).tap();
	await expect.poll(() => names.sort()).toEqual(['costs.csv', 'route.pdf']);

	// The buttons of a message have to be large enough, and in sight.
	await message.getByText('For Saturday').tap();
	const react = message.getByRole('button', { name: 'React' });
	await expect(react).toBeInViewport();
	expect((await react.boundingBox())!.width).toBeGreaterThanOrEqual(36);
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});
