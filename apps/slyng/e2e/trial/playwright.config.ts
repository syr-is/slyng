import { defineConfig } from '@playwright/test';
import base from '../playwright.config';

/** For the trial in packages/rust/slyng-bot-media: needs LiveKit, and no servers of ours. */
export default defineConfig({ ...base, testDir: '.', webServer: undefined, workers: 1 });
