import { defineConfig } from 'tsup';

export default defineConfig({
	entry: { 'voice/index': 'src/voice/index.ts' },
	format: ['esm'],
	platform: 'node',
	target: 'node22',
	// @slyng/call-keys isn't published, so it goes into the bundle.
	noExternal: ['@slyng/call-keys'],
	dts: { resolve: ['@slyng/call-keys'] },
	clean: true,
	sourcemap: true
});
