import type { ConfigService } from '@nestjs/config';
import { expect, it } from 'vitest';
import { isRegistered, websiteProblem } from './website-url';

const config = (values: Record<string, string>) =>
	({ get: (name: string, other?: string) => values[name] ?? other }) as unknown as ConfigService;
const live = config({ NODE_ENV: 'production', PUBLIC_URL: 'https://chat.example' });
const problem = (address: string, use: 'redirect' | 'logout' = 'redirect', on = live) =>
	websiteProblem(address, on, use);

it.each([
	'https://bot.example/signed-in',
	'https://bot.example/signed-in?from=slyng',
	'https://bot.example:8443',
	'http://127.0.0.1/back',
	'http://127.0.0.1:4711/back',
	'http://[::1]:4711/back'
])('takes %s', (address) => expect(problem(address)).toBeNull());

it.each([
	'bot.example/signed-in',
	'http://bot.example/signed-in',
	'http://localhost:3000/signed-in',
	'http://127.0.0.1.evil.example/back',
	'http://127.0.0.1@evil.example/back',
	'https://bot.example/#here',
	'https://user:secret@bot.example/',
	'https://chat.example/signed-in',
	'https://chat.example:8443/signed-in',
	'https://bot.example\\@other.example/',
	'https:/bot.example/',
	'https://BOT.example/',
	'https://bot.example:443/',
	'https://bot.example/a b',
	'https://bot.example/?code=1',
	'javascript:alert(1)',
	'slyng://auth/callback'
])('refuses %s', (address) => expect(problem(address)).not.toBeNull());

it("doesn't take the address of the apps for the site's own", () => {
	const withApps = config({
		NODE_ENV: 'production',
		PUBLIC_URL: 'https://chat.example',
		SLYNG_ALLOWED_ORIGINS: 'tauri://localhost'
	});
	const address = 'http://localhost:3000/signed-in';
	expect(websiteProblem(address, withApps, 'redirect', 'websites')).toBeNull();
	expect(websiteProblem(address, withApps, 'redirect', 'nothing')).not.toBeNull();
});

it('allows http on this computer only for developing, and never to tell about removals', () => {
	const local = config({ PUBLIC_URL: 'http://localhost:5174' });
	expect(problem('http://localhost:3000/a', 'redirect', local)).toBeNull();
	expect(problem('http://localhost:5174/a', 'redirect', local)).not.toBeNull();
	expect(problem('http://127.0.0.1:3000/a', 'logout', local)).toBeNull();
	expect(problem('http://127.0.0.1:3000/a', 'logout')).not.toBeNull();
});

it('allows a website on this computer in a sandbox, and in Production only a program', () => {
	const at = (
		address: string,
		own: 'nothing' | 'websites',
		use: 'redirect' | 'logout' = 'redirect'
	) => websiteProblem(address, live, use, own);
	expect(at('http://localhost:3000/back', 'websites')).toBeNull();
	expect(at('http://127.0.0.1:3000/back', 'websites')).toBeNull();
	expect(at('http://bot.example/back', 'websites')).not.toBeNull();
	expect(at('http://localhost.evil.example/back', 'websites')).not.toBeNull();
	expect(at('http://localhost:3000/left', 'websites', 'logout')).not.toBeNull();
	expect(at('http://127.0.0.1:3000/back', 'nothing')).not.toBeNull();
});

it('compares whole addresses, and leaves out the port only on this computer', () => {
	const registered = ['https://bot.example/back', 'http://127.0.0.1/back', 'http://[::1]:1/back'];
	const known = (address: string) => isRegistered(address, registered);
	expect(known('https://bot.example/back')).toBe(true);
	expect(known('http://127.0.0.1:50123/back')).toBe(true);
	expect(known('http://[::1]:50123/back')).toBe(true);
	for (const other of [
		'https://bot.example/back/',
		'https://bot.example/back?',
		'https://bot.example:444/back',
		'https://bot.example/BACK',
		'https://bot.example/x/../back',
		'https://bot.example.evil.example/back',
		'http://127.0.0.1:50123/other',
		'http://127.0.0.1:99999/back',
		'http://127.0.0.1:1@evil.example/back',
		'http://127.0.0.2:50123/back',
		'http://localhost:50123/back',
		'https://127.0.0.1:50123/back'
	]) {
		expect(known(other), other).toBe(false);
	}
});
