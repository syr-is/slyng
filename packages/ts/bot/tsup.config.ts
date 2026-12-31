import { defineConfig } from 'tsup';

export default defineConfig({
	entry: { index: 'src/index.ts' },
	format: ['esm', 'cjs'],
	platform: 'node',
	target: 'node20',
	dts: true,
	clean: true,
	sourcemap: false
});
