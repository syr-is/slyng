import { defineConfig } from 'vitest/config';

/** They play videos by the clock, so nothing else may run next to them. */
const video = ['broadcast', 'native', 'player', 'versions'].map(
	(name) => `test/voice/${name}.test.ts`
);

export default defineConfig({
	test: {
		projects: [
			{
				test: {
					name: 'quick',
					include: ['test/**/*.test.ts'],
					exclude: video,
					sequence: { groupOrder: 0 }
				}
			},
			{ test: { name: 'video', include: video, maxWorkers: 1, sequence: { groupOrder: 1 } } }
		]
	}
});
