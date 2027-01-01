import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { parseCue, readCues, textAt } from '../../src/voice/subtitles';

describe('subtitles', () => {
	it('reads times on both sides of where the playing started', () => {
		expect(parseCue('1\n00:01:02,500 --> 01:00:00,000\nHello')).toEqual({
			start: 62_500,
			end: 3_600_000,
			text: 'Hello'
		});
		// How ffmpeg writes what began before the place we jumped to.
		expect(parseCue('1\n00:00:-1,-500 --> 00:00:02,000\nHello')?.start).toBe(-1500);
		expect(parseCue('1\n00:00:01,000 --> 00:00:02,000\n ')).toBeNull();
		expect(parseCue('something else')).toBeNull();
	});

	it('reads entries as they come, with empty lines or cut anywhere', async () => {
		const times = (n: number) => `${n}\n00:00:0${n},000 --> 00:00:0${n + 1},000\n`;
		const read = async (chunks: string[]) => {
			const texts: string[] = [];
			for await (const cue of readCues(Readable.from(chunks.map((c) => Buffer.from(c))))) {
				texts.push(cue.text);
			}
			return texts;
		};
		const whole = [`${times(1)}One\n\nTwo\n\n`, `${times(2)}Three\n\n`];
		expect(await read(whole)).toEqual(['One\n\nTwo', 'Three']);
		expect(await read([whole.join('')])).toEqual(['One\n\nTwo', 'Three']);
		expect(await read([...`${times(1)}Größe\nTwo\n\n${whole[1]}`])).toEqual([
			'Größe\nTwo',
			'Three'
		]);
	});

	it('shows all that are on at a moment, and nothing in between', () => {
		const cues = [
			{ start: 0, end: 2000, text: 'a' },
			{ start: 1000, end: 2000, text: 'b' }
		];
		expect([0, 1000, 1999, 2000].map((at) => textAt(cues, at))).toEqual(['a', 'a\nb', 'a\nb', '']);
	});
});
