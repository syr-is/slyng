import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const names: Record<string, string[]> = {
	'tv.example': ['93.184.215.14'],
	'home.example': ['192.168.1.1'],
	'both.example': ['93.184.215.14', '10.0.0.7']
};
vi.mock('node:dns/promises', () => ({
	lookup: async (name: string) => {
		if (!names[name]) throw new Error('ENOTFOUND');
		return names[name].map((address) => ({ address, family: 4 }));
	}
}));
const { checkSource, isPublicAddress } = await import('../../src/voice/source');
const { gateAddress } = await import('../../src/voice/gate');

const refused = { code: 'source_refused' };

describe('checkSource', () => {
	it('allows addresses on the internet', async () => {
		expect(await checkSource('https://tv.example/a b.m3u8?x=1')).toEqual({
			input: 'https://tv.example/a%20b.m3u8?x=1',
			remote: true
		});
	});

	it.each([
		'/etc/passwd',
		'film.mp4',
		'',
		'C:\\film.mp4',
		'file:///etc/passwd',
		'FILE:/etc/passwd',
		'concat:/etc/passwd|/etc/hosts',
		'pipe:0',
		'data:text/plain,hi',
		'rtmp://tv.example/live',
		'subfile,,start,0,end,0,,:/etc/passwd',
		'-i',
		'http://'
	])('refuses %j', async (source) => {
		await expect(checkSource(source)).rejects.toMatchObject(refused);
	});

	it.each([
		'http://localhost.example',
		'http://127.0.0.1/',
		'http://2130706433/',
		'http://0x7f.1/',
		'http://[::1]/',
		'http://[::ffff:127.0.0.1]/',
		'http://169.254.169.254/latest/meta-data',
		'http://home.example/',
		'http://both.example/',
		'http://user:secret@10.1.2.3:8080/'
	])('refuses %s unless local addresses are allowed', async (source) => {
		names['localhost.example'] = ['127.0.0.1'];
		await expect(checkSource(source)).rejects.toMatchObject(refused);
		expect((await checkSource(source, { allowLocal: true })).remote).toBe(true);
	});

	it('allows files if told to, but nothing that only looks like one', async () => {
		const rules = { allowFiles: true };
		expect(await checkSource('a.mp4', rules)).toEqual({
			input: `file:${resolve('a.mp4')}`,
			remote: false
		});
		expect((await checkSource('file:///a%20b.mp4', rules)).input).toBe('file:/a b.mp4');
		await expect(checkSource('concat:a|b', rules)).rejects.toMatchObject(refused);
	});

	it('knows which addresses are public', () => {
		const local = ['100.64.1.1', '172.31.0.1', '224.0.0.1', '0.0.0.0', 'fe80::1', 'fd00::1'];
		const wrapped = ['64:ff9b::7f00:1', '2002:7f00:1::', '2001:db8::1', '::', 'nonsense'];
		expect([...local, ...wrapped].filter(isPublicAddress)).toEqual([]);
		expect(['8.8.8.8', '172.32.0.1', '2606:4700::1111'].every(isPublicAddress)).toBe(true);
	});
});

describe('the gate', () => {
	const servers: { close(): void }[] = [];
	afterEach(() => servers.splice(0).forEach((s) => s.close()));

	it("doesn't let ffmpeg follow a playlist to the local network", async () => {
		const asked: string[] = [];
		const inside = createServer((from, to) => {
			asked.push(from.url!);
			to.end('secret');
		});
		servers.push(inside);
		await new Promise<void>((done) => inside.listen(0, '127.0.0.1', done));
		const { port } = inside.address() as AddressInfo;
		const list = `#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\nhttp://127.0.0.1:${port}/a.ts\n#EXT-X-ENDLIST\n`;
		const open = (http_proxy?: string) =>
			new Promise<void>((done) => {
				const args = ['-protocol_whitelist', 'data,http,https,tcp,tls,httpproxy', '-f', 'hls'];
				const input = `data:text/plain;base64,${Buffer.from(list).toString('base64')}`;
				const env = { ...process.env, no_proxy: '', ...(http_proxy && { http_proxy }) };
				execFile('ffmpeg', [...args, '-i', input, '-f', 'null', '-'], { env }, () => done());
			});
		await open(await gateAddress());
		expect(asked).toEqual([]);
		// The same without the gate gets there, or this wouldn't show anything.
		await open();
		expect(asked).toContain('/a.ts');
	});

	it('refuses direct requests for local addresses, tunnels too', async () => {
		const gate = new URL(await gateAddress());
		const { request } = await import('node:http');
		const status = (method: string, path: string) =>
			new Promise<number>((done) => {
				const { hostname: host, port } = gate;
				const ask = request({ host, port, method, path });
				ask.on('response', (r) => done(r.statusCode!)).on('connect', (r) => done(r.statusCode!));
				ask.end();
			});
		expect(await status('GET', 'http://127.0.0.1:1/')).toBe(403);
		expect(await status('GET', '/')).toBe(403);
		expect(await status('CONNECT', 'home.example:443')).toBe(403);
	});
});
