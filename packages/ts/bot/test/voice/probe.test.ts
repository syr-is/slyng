import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { languageTag, probe, readProbe } from '../../src/voice/probe';

let dir: string;
let film: string;
beforeAll(() => {
	dir = mkdtempSync(join(tmpdir(), 'slyng-probe-'));
	film = join(dir, 'film.mkv');
	writeFileSync(join(dir, 'a.srt'), '1\n00:00:00,000 --> 00:00:01,000\nHello\n');
	execFileSync('ffmpeg', [
		...['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=25:duration=2'],
		...['-f', 'lavfi', '-i', 'sine=duration=2', '-i', join(dir, 'a.srt')],
		...['0:v', '1:a', '1:a', '2:s'].flatMap((stream) => ['-map', stream]),
		...['-metadata:s:a:0', 'language=ger', '-metadata:s:a:1', 'language=eng'],
		...['-metadata:s:a:1', 'title=The director', '-disposition:a:1', 'comment'],
		...['-metadata:s:s:0', 'language=eng', '-disposition:s:0', 'hearing_impaired'],
		...['-c:a', 'libopus', '-c:s', 'srt', film]
	]);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('probe', () => {
	it('says what is in a file', async () => {
		const { duration, video, audio, subtitles } = await probe(film, { allowFiles: true });
		expect(duration).toBeGreaterThan(1900);
		expect(video).toEqual([
			expect.objectContaining({ index: 0, width: 320, height: 240, fps: 25 })
		]);
		expect(audio).toEqual([
			{ index: 1, codec: 'opus', channels: 1, language: 'de', label: '', kind: 'main' },
			{
				index: 2,
				codec: 'opus',
				channels: 1,
				language: 'en',
				label: 'The director',
				kind: 'commentary'
			}
		]);
		expect(subtitles).toEqual([
			{ index: 3, codec: 'subrip', language: 'en', label: '', kind: 'captions', text: true }
		]);
	});

	it('opens nothing that the player would not', async () => {
		const refused = expect.objectContaining({ code: 'source_refused' });
		await expect(probe(film)).rejects.toEqual(refused);
		await expect(probe('http://127.0.0.1/film.mkv')).rejects.toEqual(refused);
		await expect(probe('concat:/etc/passwd')).rejects.toEqual(refused);
		await expect(probe(join(dir, 'a.txt'), { allowFiles: true })).rejects.toEqual(
			expect.objectContaining({ code: 'source_failed' })
		);
	});

	it('knows the codes of languages', () => {
		expect(['eng', 'ger', 'fre', 'pt_br', undefined, '!?'].map((c) => languageTag(c))).toEqual([
			'en',
			'de',
			'fr',
			'pt-BR',
			'und',
			'und'
		]);
	});

	it('tells subtitles that are pictures, and leaves out covers', () => {
		const streams = [
			{ index: 0, codec_type: 'video', codec_name: 'mjpeg', disposition: { attached_pic: 1 } },
			{ index: 1, codec_type: 'subtitle', codec_name: 'hdmv_pgs_subtitle' }
		];
		const found = readProbe(JSON.stringify({ streams }));
		expect(found.video).toEqual([]);
		expect(found.subtitles[0].text).toBe(false);
		expect(found.duration).toBeNull();
	});
});
