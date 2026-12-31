import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

const FLASH = 'lt(mod(t,2),0.2)';

/**
 * A television station: a live HLS stream of the test picture and a 440 Hz
 * tone. Every two seconds a square in the middle flashes and it beeps.
 */
export async function startStation() {
	const dir = mkdtempSync(join(tmpdir(), 'slyng-station-'));
	const square = 'drawbox=x=540:y=260:w=200:h=200:t=fill:c';
	const ffmpeg = spawn(
		'ffmpeg',
		[
			...['-loglevel', 'error', '-nostdin', '-re', '-f', 'lavfi', '-i'],
			`testsrc2=size=1280x720:rate=30,${square}=black,${square}=white:enable='${FLASH}'`,
			...['-re', '-f', 'lavfi', '-i'],
			`aevalsrc='0.2*sin(2*PI*440*t)+0.5*sin(2*PI*3000*t)*${FLASH}':s=48000`,
			...['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '30'],
			...['-c:a', 'aac', '-b:a', '128k', '-f', 'hls', '-hls_time', '1', '-hls_list_size', '10'],
			...['-hls_flags', 'delete_segments', join(dir, 'live.m3u8')]
		],
		{ stdio: ['ignore', 'ignore', 'inherit'] }
	);
	let away = false;
	const server = createServer(async (from, to) => {
		// As good as gone: it takes the question and never answers.
		while (away) await new Promise((r) => setTimeout(r, 100));
		const name = basename(new URL(from.url!, 'http://x').pathname);
		await readFile(join(dir, name)).then(
			(file) => to.end(file),
			() => to.writeHead(404).end()
		);
	});
	await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
	const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/live.m3u8`;
	for (let tries = 0; !(await fetch(url)).ok; tries++) {
		if (tries > 100) throw new Error('The station never came on');
		await new Promise((r) => setTimeout(r, 100));
	}
	return {
		url,
		/** Stop answering for a while. */
		setAway: (value: boolean) => (away = value),
		stop() {
			away = false;
			ffmpeg.kill('SIGKILL');
			server.closeAllConnections();
			server.close();
			rmSync(dir, { recursive: true, force: true });
		}
	};
}
