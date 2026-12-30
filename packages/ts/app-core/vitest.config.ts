import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vitest/config';

export default defineConfig({
	plugins: [svelte()],
	// Under Node, Svelte would load its server version, which never runs effects.
	resolve: { conditions: ['browser'] },
	test: { include: ['src/**/*.test.ts'] }
});
