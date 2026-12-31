import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { isHls, parsePlaylist } from '../../src/voice/playlist';

const list = (...lines: string[]) => parsePlaylist(lines.join('\n'));

let server: Server | undefined;
afterEach(() => server?.close());
async function serve(body: string, status = 200) {
	server = createServer((_, to) => to.writeHead(status).end(body));
	await new Promise<void>((done) => server!.listen(0, '127.0.0.1', done));
	return `http://127.0.0.1:${(server.address() as AddressInfo).port}/lists/tv.m3u`;
}

describe('parsePlaylist', () => {
	it('reads names, groups, logos and addresses', async () => {
		expect(
			await list(
				'#EXTM3U url-tvg="http://guide.example/x.xml"',
				'#EXTINF:-1 tvg-id="one.x" tvg-logo="http://x.example/1.png" group-title="News, local",One, and only',
				'http://tv.example/1.m3u8',
				'',
				'#EXTINF:-1,Two',
				'#EXTGRP:Films',
				'#EXTVLCOPT:http-user-agent=Something',
				'http://tv.example/2.ts'
			)
		).toEqual([
			{
				id: 'one.x',
				name: 'One, and only',
				group: 'News, local',
				logo: 'http://x.example/1.png',
				url: 'http://tv.example/1.m3u8'
			},
			{ id: '', name: 'Two', group: 'Films', logo: '', url: 'http://tv.example/2.ts' }
		]);
	});

	it('copes with messy ones', async () => {
		const entries = await parsePlaylist(
			[
				'\uFEFF#EXTM3U',
				"  #extinf:-1 TVG-LOGO=http://x.example/a.png group-title='Kids' , It's on ",
				'http://tv.example/a',
				'#EXTINF:-1 tvg-name="From the tag",',
				'http://tv.example/b',
				'#EXTINF:-1 group-title="never closed,Broken',
				'http://tv.example/c',
				'#EXTINF:0,No address',
				'#EXTINF:0,Next one',
				'http://tv.example/d',
				'http://tv.example/some%20film.mp4?x=1'
			].join('\r\n')
		);
		expect(entries.map((e) => [e.name, e.group, e.logo])).toEqual([
			["It's on", 'Kids', 'http://x.example/a.png'],
			['From the tag', '', ''],
			['Broken', '', ''],
			['Next one', '', ''],
			['some film.mp4', '', '']
		]);
		expect(await parsePlaylist('')).toEqual([]);
	});

	it('is quick with tens of thousands of channels', async () => {
		const lines = Array.from(
			{ length: 50_000 },
			(_, i) =>
				`#EXTINF:-1 tvg-id="${i}" group-title="G${i % 90}",Channel ${i}\nhttp://x.example/${i}`
		);
		const from = performance.now();
		expect(await list('#EXTM3U', ...lines)).toHaveLength(50_000);
		expect(performance.now() - from).toBeLessThan(2000);
	});

	it('tells a stream from a list', async () => {
		const media = '#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6.0,\nseg1.ts';
		const master = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nlow.m3u8';
		expect([media, master].map(isHls)).toEqual([true, true]);
		expect(isHls('#EXTM3U\n#EXTINF:-1,One\nhttp://x.example/1.m3u8')).toBe(false);
		await expect(parsePlaylist(media)).rejects.toThrow('single stream');
	});

	const allowLocal = true;
	it('loads one from an address', async () => {
		const url = await serve('#EXTM3U\n#EXTINF:-1,One\n../one.ts');
		const [one] = await parsePlaylist(url, { allowLocal });
		expect(one.url).toBe(new URL('/one.ts', url).href);
		await expect(parsePlaylist(url, { allowLocal, maxBytes: 10 })).rejects.toThrow('bigger');
	});

	it('says what is wrong with an address', async () => {
		await expect(parsePlaylist(await serve('no', 404), { allowLocal })).rejects.toThrow('404');
		server?.close();
		await expect(
			parsePlaylist(await serve('<!doctype html><p>Hi'), { allowLocal })
		).rejects.toThrow('web page');
	});
});

describe('lists that are a little odd', () => {
	it('takes single quotes around values, and apostrophes in names', async () => {
		const [news, kids] = await parsePlaylist(
			"#EXTM3U\n#EXTINF:-1 group-title='News, local',Channel\nhttp://a.example/1\n#EXTINF:-1,Kid's TV, HD\nhttp://a.example/2"
		);
		expect(news).toMatchObject({ name: 'Channel', group: 'News, local' });
		expect(kids.name).toBe("Kid's TV, HD");
	});

	it('never makes a name out of a login or a token', async () => {
		const list = ['http://user:pw@host.example', 'http://user:pw@host.example/', '?token=secret'];
		const entries = await parsePlaylist(`#EXTM3U\n${list.join('\n')}`);
		expect(entries.map((e) => e.name)).toEqual(Array(3).fill('Unnamed channel'));
	});

	it('looks for relative addresses where a redirect led', async () => {
		const answer = new Response('#EXTM3U\n#EXTINF:-1,One\nchannel.ts');
		Object.defineProperty(answer, 'url', { value: 'http://a.example/lists/tv.m3u' });
		const [one] = await parsePlaylist('http://a.example/alias.m3u', { fetch: async () => answer });
		expect(one.url).toBe('http://a.example/lists/channel.ts');
	});
});
