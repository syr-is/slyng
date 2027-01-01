import { defineConfig } from 'tsup';

export default defineConfig({
	// The first one has no schemas in it, so that bots don't carry zod along.
	entry: ['src/index.ts', 'src/verify.ts'],
	format: ['esm', 'cjs'],
	// They only come as ES modules, and the API isn't one.
	noExternal: [/^@noble\//],
	dts: true,
	clean: true,
	sourcemap: true,
	target: 'es2022'
});
