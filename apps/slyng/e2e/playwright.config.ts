import { defineConfig, devices } from '@playwright/test';
import {
	API_URL,
	OTHER_API_URL,
	OTHER_WEB_PORT,
	OTHER_WEB_URL,
	WEB_PORT,
	WEB_URL,
	apiEnv,
	otherApiEnv
} from './lib/env';

/** Each server has a worker of its own, for exports and imports. */
const worker = (env: Record<string, string>) => ({
	command: '../../../packages/rust/target/debug/slyng-worker',
	env,
	wait: { stdout: /Slyng worker/ },
	gracefulShutdown: { signal: 'SIGTERM' as const, timeout: 5_000 },
	stdout: process.env.E2E_API_LOG ? ('pipe' as const) : ('ignore' as const)
});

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
					args: [
						'--use-fake-device-for-media-stream',
						'--use-fake-ui-for-media-stream',
						// Tests listen inside the page. A laptop with its lid closed has no output.
						'--disable-audio-output'
					]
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
		},
		{
			command: 'node dist/main',
			cwd: '../api',
			url: `${OTHER_API_URL}/.well-known/syr`,
			env: otherApiEnv,
			reuseExistingServer: false,
			stdout: process.env.E2E_API_LOG ? 'pipe' : 'ignore'
		},
		{
			command: `pnpm exec vite preview --port ${OTHER_WEB_PORT}`,
			cwd: '../web',
			url: OTHER_WEB_URL,
			env: { SLYNG_API_PROXY: OTHER_API_URL },
			reuseExistingServer: false
		},
		worker(apiEnv),
		worker(otherApiEnv)
	]
});
