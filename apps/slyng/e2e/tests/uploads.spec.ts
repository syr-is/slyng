import { expect, test } from '@playwright/test';
import { makeServer, signUp } from '../lib/people';
import { row } from '../lib/ui';

/** A red 2×2 picture. */
const PICTURE = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg==',
	'base64'
);

test('files sent in a channel reach the others whole', async ({ browser }) => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const space = await makeServer(maren, [teo]);
	const mine = await maren.open(browser, space.url('lounge'));
	const theirs = await teo.open(browser, space.url('lounge'));

	await mine
		.locator('input[type=file]')
		.first()
		.setInputFiles([
			{ name: 'fern.png', mimeType: 'image/png', buffer: PICTURE },
			{ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Bring the map') }
		]);
	await expect(mine.getByText('Ready', { exact: true })).toHaveCount(2);
	const composer = mine.getByRole('textbox', { name: /^Message / });
	await composer.fill('From the hike');
	await composer.press('Enter');

	const message = row(theirs, 'From the hike');
	await expect(message.getByText('notes.txt')).toBeVisible();
	const picture = message.locator('img[alt="fern.png"]');
	await expect.poll(() => picture.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(2);
});
