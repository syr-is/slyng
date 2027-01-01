import { execFile } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

/** Takes a while, and the server hangs up on a test that waits without doing anything else. */
const run = promisify(execFile);

/** The tones of the film's two sound tracks, in Hz. */
export const ENGLISH = 440;
export const SPANISH = 880;
/** Each subtitle is on for so long, one right after the other. */
export const CUE_SECONDS = 2;

const time = (seconds: number) =>
	`00:${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')},000`;

/** The number in a subtitle is odd while the square in the picture is white. */
const subtitles = (word: string, seconds: number) =>
	Array.from({ length: seconds / CUE_SECONDS }, (_, i) =>
		[
			i + 1,
			`${time(i * CUE_SECONDS)} --> ${time((i + 1) * CUE_SECONDS)}`,
			`<b>${word}</b> ${i} &lt;i&gt;`,
			''
		].join('\n')
	).join('\n');

/**
 * An MKV file with the test picture, two sound tracks and two subtitles. The
 * square in the middle is white for as long as every second subtitle is on.
 */
export async function makeFilm(seconds = 180): Promise<string> {
	const dir = mkdtempSync(join(tmpdir(), 'slyng-film-'));
	for (const word of ['English', 'Spanish']) {
		writeFileSync(join(dir, `${word}.srt`), subtitles(word, seconds));
	}
	const square = 'drawbox=x=540:y=260:w=200:h=200:t=fill:c';
	const white = `mod(floor(t/${CUE_SECONDS}),2)`;
	const tone = (hz: number) => ['-f', 'lavfi', '-i', `sine=frequency=${hz}:sample_rate=48000`];
	const film = join(dir, 'film.mkv');
	await run('ffmpeg', [
		...['-loglevel', 'error', '-nostdin', '-f', 'lavfi', '-i'],
		`testsrc2=size=1280x720:rate=30,${square}=black,${square}=white:enable='${white}'`,
		...tone(ENGLISH),
		...tone(SPANISH),
		...['-i', join(dir, 'English.srt'), '-i', join(dir, 'Spanish.srt')],
		...['0:v', '1:a', '2:a', '3:s', '4:s'].flatMap((stream) => ['-map', stream]),
		...['-metadata:s:a:0', 'language=eng', '-metadata:s:a:1', 'language=spa'],
		...['-metadata:s:s:0', 'language=eng', '-metadata:s:s:1', 'language=spa'],
		...['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '60'],
		...['-c:a', 'libopus', '-c:s', 'srt', '-t', String(seconds), film]
	]);
	return film;
}

/** A video that any browser plays, with the test picture and the English tone. */
export async function makeClip(seconds = 60): Promise<string> {
	const clip = join(mkdtempSync(join(tmpdir(), 'slyng-clip-')), 'Holiday.webm');
	await run('ffmpeg', [
		...['-loglevel', 'error', '-nostdin'],
		...['-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30'],
		...['-f', 'lavfi', '-i', `sine=frequency=${ENGLISH}:sample_rate=48000`],
		...['-c:v', 'libvpx', '-deadline', 'realtime', '-cpu-used', '8', '-b:v', '3M'],
		...['-c:a', 'libopus', '-t', String(seconds), clip]
	]);
	return clip;
}
