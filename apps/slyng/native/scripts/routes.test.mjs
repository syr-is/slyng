import assert from 'node:assert/strict';
import { globSync } from 'node:fs';
import { test } from 'node:test';

const pages = (app) =>
	globSync('**/+page.svelte', { cwd: new URL(`../../${app}/src/routes`, import.meta.url).pathname });

// A page missing here doesn't fail to open: another one catches its address.
// Files used to open as a conversation called "library".
test('the apps have every page the website has', () => {
	// Other websites send a browser to these, and get it back.
	const webOnly = ['auth/platform-consent/+page.svelte', 'sign-in/+page.svelte'];
	const here = pages('native');
	assert.deepEqual(
		pages('web').filter((page) => !here.includes(page) && !webOnly.includes(page)),
		[]
	);
});
