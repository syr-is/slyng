import { defineConfig } from 'tsup';

export default defineConfig({
	entry: {
		index: 'src/index.ts',
		'voice/index': 'src/voice/index.ts',
		dashboard: 'src/dashboard.ts'
	},
	format: ['esm', 'cjs'],
	platform: 'node',
	target: 'node20',
	// So that a bot which never joins a call never loads what calls need.
	splitting: true,
	// @slyng/call-keys isn't published, so it goes into the bundle.
	noExternal: ['@slyng/call-keys'],
	dts: { resolve: ['@slyng/call-keys'] },
	clean: true,
	sourcemap: false
});
