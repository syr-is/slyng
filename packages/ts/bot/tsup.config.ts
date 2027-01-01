import { defineConfig } from 'tsup';

export default defineConfig({
	entry: {
		index: 'src/index.ts',
		'voice/index': 'src/voice/index.ts',
		dashboard: 'src/dashboard.ts',
		'sign-in': 'src/sign-in.ts'
	},
	format: ['esm', 'cjs'],
	platform: 'node',
	target: 'node20',
	// So that a bot which never joins a call never loads what calls need.
	splitting: true,
	// There is `__filename` instead.
	esbuildOptions(options, { format }) {
		if (format === 'cjs') options.define = { ...options.define, 'import.meta.url': 'undefined' };
	},
	// These aren't published, so they go into the bundle.
	noExternal: ['@slyng/call-keys', '@slyng/key-trees'],
	dts: { resolve: ['@slyng/call-keys', '@slyng/key-trees'] },
	clean: true,
	sourcemap: false
});
