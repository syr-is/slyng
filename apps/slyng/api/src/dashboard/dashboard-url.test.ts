import { describe, expect, it } from 'vitest';
import type { ConfigService } from '@nestjs/config';
import { dashboardProblem } from './dashboard-url';

const config = (values: Record<string, string>) =>
	({ get: (name: string, or?: string) => values[name] ?? or }) as unknown as ConfigService;
const live = config({
	NODE_ENV: 'production',
	PUBLIC_URL: 'https://chat.example',
	S3_PUBLIC_URL: 'https://files.example/slyng',
	LIVEKIT_PUBLIC_URL: 'wss://calls.example',
	SLYNG_ALLOWED_ORIGINS: 'https://admin.example, tauri://localhost'
});
const development = config({ NODE_ENV: 'development', PUBLIC_URL: 'http://localhost:5174' });

describe('the address of a dashboard', () => {
	it.each([
		'https://dash.example',
		'https://dash.example:8443/a?b=c',
		'https://xn--bcher-kva.example'
	])('takes %s', (url) => expect(dashboardProblem(url, live)).toBeNull());

	it.each([
		'http://dash.example',
		'http://localhost:3000',
		'ftp://dash.example',
		'javascript:alert(1)',
		'https://me:secret@dash.example',
		'nonsense'
	])('refuses %s on a live site', (url) => expect(dashboardProblem(url, live)).toBeTruthy());

	it.each([
		'https://chat.example',
		'https://CHAT.example/somewhere',
		'https://chat.example:8443',
		'https://files.example',
		'https://calls.example',
		'https://admin.example'
	])("refuses %s, which is the site's own", (url) =>
		expect(dashboardProblem(url, live)).toMatch(/domain of its own/)
	);

	it.each([
		'https://*.example',
		'https://a;b.example',
		'https://a,b.example',
		'https://chat.example.'
	])('refuses %s, which would change the header or hide an own domain', (url) =>
		expect(dashboardProblem(url, live)).toBeTruthy()
	);

	it('allows another port of this computer in development only', () => {
		expect(dashboardProblem('http://localhost:3000', development)).toBeNull();
		expect(dashboardProblem('http://127.0.0.1:3000', development)).toBeNull();
		expect(dashboardProblem('http://localhost:5174', development)).toBeTruthy();
		expect(dashboardProblem('http://dash.example', development)).toBeTruthy();
	});

	it('allows this computer for a sandbox of a live site', () => {
		expect(dashboardProblem('http://localhost:3000', live, true)).toBeNull();
		expect(dashboardProblem('http://127.0.0.1:3000', live, true)).toBeNull();
		expect(dashboardProblem('http://localhost:3000', live)).toBeTruthy();
		expect(dashboardProblem('http://dash.example', live, true)).toBeTruthy();
	});

	it("isn't in development when NODE_ENV is missing on a site with https", () => {
		const forgot = config({ PUBLIC_URL: 'https://chat.example' });
		expect(dashboardProblem('http://localhost:3000', forgot)).toBeTruthy();
	});
});
