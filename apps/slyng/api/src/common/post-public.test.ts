import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, it } from 'vitest';
import { mayCall, postPublic } from './post-public';

const servers: Server[] = [];
afterEach(() => servers.splice(0).forEach((server) => server.close()));

/** Notes what it gets, and answers with a redirect. */
async function listen() {
	const got: string[] = [];
	const server = createServer(async (req, res) => {
		let body = '';
		for await (const chunk of req) body += chunk;
		got.push(`${req.method} ${req.url} ${body}`);
		res.writeHead(302, { Location: '/elsewhere' }).end();
	}).listen(0, '127.0.0.1');
	servers.push(server);
	await once(server, 'listening');
	return { got, port: (server.address() as AddressInfo).port };
}

it.each(['8.8.8.8', '2606:4700::1111'])('may call %s', (ip) =>
	expect(mayCall(ip, false)).toBe(true)
);
it.each([
	'127.0.0.1',
	'10.1.2.3',
	'172.20.0.3',
	'192.168.1.1',
	'100.64.0.1',
	'169.254.169.254',
	'198.18.0.1',
	'0.0.0.0',
	'::1',
	'::',
	'fd00::1',
	'fe80::1',
	'::ffff:127.0.0.1',
	'::7f00:1',
	'64:ff9b::7f00:1',
	'2002:7f00:1::',
	'not an address'
])('may not call %s', (ip) => expect(mayCall(ip, false)).toBe(false));

it('sends a form, and leaves a redirect alone', async () => {
	const { got, port } = await listen();
	const url = new URL(`http://127.0.0.1:${port}/out`);
	expect(await postPublic(url, { logout_token: 'a.b' }, { allowPrivate: true })).toBe(302);
	expect(got).toEqual(['POST /out logout_token=a.b']);
});

it('sends bytes with their own headers', async () => {
	const seen: unknown[] = [];
	const server = createServer(async (req, res) => {
		const chunks: Buffer[] = [];
		for await (const chunk of req) chunks.push(chunk as Buffer);
		seen.push(req.headers.ttl, req.headers['content-type'], [...Buffer.concat(chunks)]);
		res.writeHead(201).end();
	}).listen(0, '127.0.0.1');
	servers.push(server);
	await once(server, 'listening');
	const url = new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
	const headers = { TTL: '60', 'Content-Type': 'application/octet-stream' };
	expect(await postPublic(url, Buffer.from([0, 255, 128]), { allowPrivate: true, headers })).toBe(
		201
	);
	expect(seen).toEqual(['60', 'application/octet-stream', [0, 255, 128]]);
});

it('looks at what a name leads to, when it connects', async () => {
	const { got, port } = await listen();
	// A public name for 127.0.0.1 passes every check of the name alone.
	for (const host of ['localhost', '127.0.0.1', '[::1]', '[::ffff:127.0.0.1]', '2130706433']) {
		const url = new URL(`http://${host}:${port}/out`);
		await expect(postPublic(url, {}, { allowPrivate: false }), host).rejects.toThrow();
	}
	expect(got).toEqual([]);
});

it('gives up on a server that never answers', async () => {
	const server = createServer(() => {}).listen(0, '127.0.0.1');
	servers.push(server);
	await once(server, 'listening');
	const url = new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
	const sent = postPublic(url, {}, { allowPrivate: true, timeoutMs: 100 });
	await expect(sent).rejects.toThrow();
	server.closeAllConnections();
});
