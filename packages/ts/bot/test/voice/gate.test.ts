import { execFile } from 'node:child_process';
import { createServer, request, type IncomingMessage, type RequestListener } from 'node:http';
import { createServer as createSocketServer, type AddressInfo, type Server } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';

// `tv.example` is a server on the internet that happens to be here.
vi.mock('../../src/voice/source', async (original) => {
	const real = await original<typeof import('../../src/voice/source')>();
	return {
		...real,
		publicAddresses: async (host: string) =>
			host === 'tv.example' ? ['127.0.0.1'] : real.publicAddresses(host)
	};
});
const { GATED, gateAddress, original, throughGate } = await import('../../src/voice/gate');
const { parsePlaylist } = await import('../../src/voice/playlist');

const servers: Server[] = [];
afterEach(() => servers.splice(0).forEach((s) => s.close()));
async function listen(server: Server): Promise<number> {
	servers.push(server);
	await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
	return (server.address() as AddressInfo).port;
}
const serve = (answer: RequestListener) => listen(createServer(answer));

async function get(path: string) {
	const { hostname: host, port } = new URL(await gateAddress());
	return new Promise<{ status: number; headers: Record<string, unknown>; body: string }>((done) => {
		request({ host, port, path }, (answer) => {
			let body = '';
			answer.on('data', (c) => (body += c));
			answer.on('end', () => done({ status: answer.statusCode!, headers: answer.headers, body }));
		}).end();
	});
}

describe('the gate', () => {
	it('keeps ffmpeg from dialling an address itself', async () => {
		let dialled = 0;
		const inside = await listen(createSocketServer((s) => (dialled++, s.destroy())));
		const asked: string[] = [];
		const port = await serve((from, to) => {
			asked.push(from.url!);
			const lines = ['httpproxy', 'https', 'http'].map((s) => `${s}://127.0.0.1:${inside}/x.ts`);
			to.end(
				`#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\n${lines.join('\n#EXTINF:2,\n')}\n#EXT-X-ENDLIST\n`
			);
		});
		const env = { ...process.env, no_proxy: '', http_proxy: await gateAddress() };
		const input = `http://tv.example:${port}/list.m3u8`;
		const args = ['-protocol_whitelist', GATED, '-i', input, '-f', 'null', '-'];
		await new Promise<void>((done) => execFile('ffmpeg', args, { env }, () => done()));
		expect(asked).toContain('/list.m3u8');
		expect(dialled).toBe(0);
	});

	it('reads ahead of ffmpeg, but not without end', async () => {
		const MB = 2 ** 20;
		let sent = 0;
		const port = await serve((_, to) => {
			const more = () => {
				while (sent < 256 * MB) {
					sent += MB;
					if (!to.write(Buffer.alloc(MB))) return void to.once('drain', more);
				}
				to.end();
			};
			more();
		});
		const { hostname: host, port: gate } = new URL(await gateAddress());
		const asking = request({ host, port: gate, path: `http://tv.example:${port}/film.ts` });
		// Takes nothing after the first bit, like an ffmpeg that is told to wait.
		const answer = await new Promise<IncomingMessage>((done) =>
			asking.once('response', done).end()
		);
		await expect.poll(() => sent, { timeout: 20_000 }).toBeGreaterThan(12 * MB);
		await new Promise((done) => setTimeout(done, 300));
		// The system's own buffers come on top, and differ a lot.
		expect(sent).toBeLessThan(96 * MB);
		answer.destroy();
	}, 30_000);

	it('marks https addresses in playlists and redirects, and leaves the rest alone', async () => {
		const list =
			'#EXTM3U\n#EXT-X-KEY:URI="https://a.example/k"\nhttps://u:p@b.example:8443/s.ts\nc.ts\n';
		const port = await serve((from, to) => {
			if (from.url === '/go') to.writeHead(302, { location: 'https://a.example/x' }).end();
			else if (from.url === '/list')
				to.writeHead(206, { 'content-range': 'bytes 0-9/9' }).end(list);
			else to.end('https://a.example is not a playlist');
		});
		expect((await get(`http://tv.example:${port}/go`)).headers.location).toBe(
			'http://_tls.a.example/x'
		);
		const { status, body } = await get(`http://tv.example:${port}/list`);
		expect(status).toBe(200);
		expect(body).toBe(
			'#EXTM3U\n#EXT-X-KEY:URI="http://_tls.a.example/k"\nhttp://u:p@_tls.b.example:8443/s.ts\nc.ts\n'
		);
		expect((await get(`http://tv.example:${port}/text`)).body).toContain('https://');
		expect(throughGate('http://a.example/')).toBe('http://a.example/');
	});

	it('finds its way back from the marked address, with the port ffmpeg adds', () => {
		expect(original('http://_tls.a.example:80/x')).toBe('https://a.example/x');
		expect(original('http://u:p@_tls.a.example:8443/x')).toBe('https://u:p@a.example:8443/x');
		expect(original('http://_tls.a.example:8080/')).toBe('https://a.example:8080/');
		expect(original('http://a.example:80/x')).toBe('http://a.example:80/x');
	});

	it.each([
		'HTTP/1.1 099 Hi\r\n\r\n',
		'HTTP/1.1 200 OK\r\nTrailer: x\r\nContent-Length: 2\r\n\r\nhi'
	])('survives %j', async (answer) => {
		const port = await listen(
			createSocketServer((s) => {
				s.on('error', () => {});
				s.once('data', () => s.end(answer));
			})
		);
		expect([200, 502]).toContain((await get(`http://tv.example:${port}/`)).status);
	});
});

describe('parsePlaylist', () => {
	it('is not led to the local network', async () => {
		const secret = await serve((_, to) => to.end('admin:hunter2'));
		const port = await serve((_, to) =>
			to.writeHead(302, { location: `http://127.0.0.1:${secret}/` }).end()
		);
		await expect(parsePlaylist(`http://127.0.0.1:${secret}/`)).rejects.toThrow('local network');
		await expect(parsePlaylist(`http://tv.example:${port}/`)).rejects.toThrow('local network');
		expect(await parsePlaylist(`http://127.0.0.1:${secret}/`, { allowLocal: true })).toHaveLength(
			1
		);
	});

	it('gets through a very long line', async () => {
		const start = performance.now();
		await parsePlaylist(`#EXTM3U\n#EXTINF:-1 ${'a'.repeat(1_000_000)},One\nhttp://a.example/1\n`);
		expect(performance.now() - start).toBeLessThan(1000);
	});
});
