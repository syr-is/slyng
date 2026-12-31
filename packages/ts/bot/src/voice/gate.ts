/**
 * A proxy on this computer that ffmpeg has to go through. Checking the address
 * someone gave isn't enough: it may redirect, or be a playlist that names
 * addresses on the local network, and ffmpeg follows both.
 */

import { createServer, request, type IncomingHttpHeaders, type Server } from 'node:http';
import { connect, type AddressInfo, type Socket } from 'node:net';
import { publicAddresses } from './source';

const CONNECT_TIMEOUT_MS = 15_000;

function listen(): Promise<Server> {
	const server = createServer(async (from, to) => {
		try {
			const url = new URL(from.url ?? '');
			if (url.protocol !== 'http:') throw new Error();
			// Connect to what was checked, not to what a second lookup says.
			const [host] = await publicAddresses(url.hostname);
			const headers: IncomingHttpHeaders = { ...from.headers, host: url.host };
			delete headers['proxy-connection'];
			const onward = request(
				{
					host,
					port: url.port || 80,
					method: from.method,
					path: url.pathname + url.search,
					headers
				},
				(answer) => {
					to.writeHead(answer.statusCode ?? 502, answer.headers);
					answer.pipe(to);
					answer.on('error', () => to.destroy());
				}
			);
			onward.on('error', () => (to.headersSent ? to.destroy() : to.writeHead(502).end()));
			to.on('close', () => onward.destroy());
			from.pipe(onward);
		} catch {
			to.writeHead(403).end();
		}
	});
	server.on('connect', async (from, socket, head) => {
		const near = socket as Socket;
		near.on('error', () => near.destroy());
		try {
			const url = new URL(`https://${from.url}`);
			const [host] = await publicAddresses(url.hostname);
			const far = connect({ host, port: Number(url.port || 443) });
			far.setTimeout(CONNECT_TIMEOUT_MS, () => far.destroy());
			far.once('connect', () => {
				far.setTimeout(0);
				near.write('HTTP/1.1 200 OK\r\n\r\n');
				far.write(head);
				far.pipe(near).pipe(far);
			});
			far.on('error', () => near.destroy());
			far.on('close', () => near.destroy());
			near.on('close', () => far.destroy());
		} catch {
			near.end('HTTP/1.1 403 Forbidden\r\n\r\n');
		}
	});
	return new Promise((resolve, reject) => {
		server.once('error', reject);
		server.listen(0, '127.0.0.1', () => {
			// It shouldn't keep a bot running that has nothing else to do.
			server.unref();
			resolve(server);
		});
	});
}

let gate: Promise<Server> | undefined;

/** The address of the proxy, which is started once and shared. */
export async function gateAddress(): Promise<string> {
	gate ??= listen();
	const { port } = (await gate).address() as AddressInfo;
	return `http://127.0.0.1:${port}`;
}
