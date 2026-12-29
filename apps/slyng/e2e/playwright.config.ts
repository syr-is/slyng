import { defineConfig, devices } from '@playwright/test';
import { API_URL, WEB_PORT, WEB_URL, apiEnv } from './lib/env';

export default defineConfig({
	testDir: './tests',
	fullyParallel: true,
	forbidOnly: !!process.env.CI,
	retries: process.env.CI ? 1 : 0,
	workers: process.env.CI ? 2 : 4,
	timeout: 60_000,
	expect: { timeout: 10_000 },
	reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
	use: {
		baseURL: WEB_URL,
		trace: 'retain-on-failure',
		screenshot: 'only-on-failure',
		permissions: ['microphone', 'camera', 'clipboard-read', 'clipboard-write']
	},
	projects: [
		{
			name: 'chromium',
			use: {
				...devices['Desktop Chrome'],
				launchOptions: {
					args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']
				}
			}
		}
	],
	webServer: [
		{
			command: 'node dist/main',
			cwd: '../api',
			url: `${API_URL}/.well-known/syr`,
			env: apiEnv,
			reuseExistingServer: false,
			stdout: process.env.E2E_API_LOG ? 'pipe' : 'ignore'
		},
		{
			command: `pnpm exec vite preview --port ${WEB_PORT}`,
			cwd: '../web',
			url: WEB_URL,
			env: { SLYNG_API_PROXY: API_URL },
			reuseExistingServer: false
		}
	]
});
