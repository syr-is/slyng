import { expect, test } from '@playwright/test';
import { request, signUp, type Person } from '../lib/people';

const enc = encodeURIComponent;
const PIXEL = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
	'base64'
);

async function befriend(a: Person, b: Person) {
	await a.ok('POST', '/users/@me/friends', { user_id: b.did });
	await b.ok('POST', `/users/@me/friends/${enc(a.did)}/accept`);
}

async function publish(who: Person, audience?: string): Promise<string> {
	const { data } = await who.ok('POST', '/stories/presign', {
		filename: 'kettle.png',
		mime_type: 'image/png',
		size: PIXEL.length,
		audience
	});
	const put = await fetch(data.signed_url, {
		method: 'PUT',
		body: PIXEL,
		headers: { 'content-type': 'image/png' }
	});
	expect(put.ok).toBe(true);
	await who.ok('POST', `/stories/${data.local_id}/complete`, {});
	return data.local_id;
}

const seen = async (who: Person, author: Person): Promise<string[]> =>
	(await who.ok('GET', `/stories/of/${enc(author.did)}`)).data.slides.map(
		(s: { audience: string }) => s.audience
	);
const feed = async (who: Person) => (await who.ok('GET', '/stories/feed')).data;

test('each story is only for those it was made for', async () => {
	const [maren, stranger, follower, friend, close] = await Promise.all(
		['Maren', 'Sam', 'Priya', 'Teo', 'Lior'].map((name) => signUp(name))
	);
	await befriend(maren, friend);
	await befriend(maren, close);
	await maren.ok('PUT', `/users/@me/close-friends/${enc(close.did)}`);
	await follower.ok('POST', '/follows', { followed_did: maren.did });

	const hash = async () => (await request('GET', `/public/hash/${enc(maren.did)}`)).body.data;
	const reel = async () =>
		(await request('GET', `/public/stories/${enc(maren.did)}`)).body.data.slides;
	const open = await publish(maren);
	const before = await hash();
	await publish(maren, 'followers');
	await publish(maren, 'friends');
	await publish(maren, 'close_friends');

	// Nothing of the others shows on the outside.
	expect(await hash()).toEqual(before);
	expect((await reel()).map((s: { id: string }) => s.id)).toEqual([open]);
	expect((await request('GET', `/stories/of/${enc(maren.did)}`)).status).toBe(403);
	expect((await request('GET', '/stories/feed')).status).toBe(403);
	const uploads = await request('GET', `/public/uploads/${enc(maren.did)}`);
	expect(uploads.body.data).toEqual([]);

	expect(await seen(stranger, maren)).toEqual(['public']);
	expect(await seen(follower, maren)).toEqual(['public', 'followers']);
	expect(await seen(friend, maren)).toEqual(['public', 'friends']);
	expect(await seen(close, maren)).toEqual(['public', 'friends', 'close_friends']);
	expect(await feed(stranger)).toEqual([]);
	expect(await feed(friend)).toMatchObject([{ did: maren.did, for_close_friends: false }]);
	expect(await feed(close)).toMatchObject([{ did: maren.did, for_close_friends: true }]);

	await follower.ok('DELETE', `/follows?followed_did=${enc(maren.did)}`);
	expect(await seen(follower, maren)).toEqual(['public']);

	// The file opens with the link that ends, and not without what signs it.
	const [, restricted] = (await feed(friend))[0].slides;
	expect(Date.parse(restricted.expires_at)).toBeGreaterThan(Date.now());
	expect((await fetch(restricted.url)).status).toBe(200);
	expect((await fetch(restricted.url.split('?')[0])).ok).toBe(false);
	expect(restricted.url.split('?')[0]).not.toContain('/public/');

	await maren.ok('DELETE', `/users/@me/close-friends/${enc(close.did)}`);
	expect(await seen(close, maren)).toEqual(['public', 'friends']);
	await maren.ok('DELETE', `/users/@me/friends/${enc(friend.did)}`);
	expect(await seen(friend, maren)).toEqual(['public']);
	await maren.ok('POST', '/users/@me/blocklist', { user_id: close.did });
	expect(await seen(close, maren)).toEqual([]);
	expect(await seen(maren, close)).toEqual([]);
});

test('a friend gets to see it in the app, and sees who it is for', async ({ browser }) => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	await befriend(maren, teo);
	await maren.ok('PUT', `/users/@me/close-friends/${enc(teo.did)}`);
	const page = await teo.open(browser, '/channels/@me/friends');
	await expect(page.getByText('Your friends')).toBeVisible();

	// It shows up by itself.
	await publish(maren, 'close_friends');
	await page.getByRole('button', { name: "Maren's story for close friends" }).click();
	const viewer = page.getByRole('dialog');
	await expect(viewer).toContainText('Close friends');
	const picture = viewer.locator('img[draggable="false"]').last();
	await expect
		.poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth))
		.toBeGreaterThan(0);
});

test('on a phone, stories go on to the next person, wait while held, and close with a swipe', async ({
	browser
}) => {
	const [teo, maren, sam] = await Promise.all(['Teo', 'Maren', 'Sam'].map((n) => signUp(n)));
	await befriend(maren, teo);
	await befriend(sam, teo);
	await publish(sam, 'friends');
	await publish(maren, 'friends');
	await publish(maren, 'friends');
	const page = await teo.open(browser, '/home', {
		viewport: { width: 390, height: 844 },
		hasTouch: true,
		isMobile: true
	});
	const finger = await page.context().newCDPSession(page);
	const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) =>
		finger.send('Input.dispatchTouchEvent', {
			type,
			touchPoints: type === 'touchEnd' ? [] : [{ x, y }]
		});
	const viewer = page.getByRole('dialog');
	const title = (text: string) => viewer.getByRole('heading', { name: text });

	await page.getByRole('button', { name: "Maren's story" }).tap();
	await expect(title("Maren's story, 1 of 2")).toBeAttached();
	// The whole screen, whatever the page around it does.
	await expect.poll(() => viewer.boundingBox()).toEqual({ x: 0, y: 0, width: 390, height: 844 });

	// Longer than a picture stays by itself.
	await touch('touchStart', 300, 500);
	await expect(viewer.getByText('Maren', { exact: true })).toBeVisible();
	await page.waitForTimeout(6000);
	await expect(title("Maren's story, 1 of 2")).toBeAttached();
	await touch('touchEnd');
	// Letting go isn't a tap.
	await page.waitForTimeout(300);
	await expect(title("Maren's story, 1 of 2")).toBeAttached();

	// Otherwise they go on by themselves, which would look the same.
	await viewer.getByRole('button', { name: 'Pause' }).tap();
	await page.touchscreen.tap(300, 500);
	await expect(title("Maren's story, 2 of 2")).toBeAttached();
	await page.touchscreen.tap(60, 500);
	await expect(title("Maren's story, 1 of 2")).toBeAttached();

	await touch('touchStart', 320, 500);
	for (const x of [280, 220, 140]) await touch('touchMove', x, 500);
	await touch('touchEnd');
	await expect(title("Sam's story")).toBeAttached();
	await viewer.getByRole('button', { name: 'Pause' }).tap();

	await touch('touchStart', 200, 300);
	for (const y of [340, 420, 520]) await touch('touchMove', 200, y);
	await touch('touchEnd');
	await expect(viewer).toBeHidden();
});
