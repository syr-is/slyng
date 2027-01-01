/**
 * A proxy on this computer that ffmpeg has to go through. Checking the address
 * someone gave isn't enough: it may redirect, or be a playlist that names
 * addresses on the local network, and ffmpeg follows both.
 *
 * ffmpeg only gets to speak plain http to this proxy. If it could do https
 * through it, a playlist could use the same means to reach any address
 * directly. So https addresses are handed to it as http ones with a mark, in
 * playlists and redirects too, and the proxy does the encrypted part.
 */

import {
	createServer,
	request as httpRequest,
	type IncomingHttpHeaders,
	type IncomingMessage,
	type Server,
	type ServerResponse
} from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP, type AddressInfo } from 'node:net';
import { PassThrough, type Readable } from 'node:stream';
import { publicAddresses } from './source';

/** What ffmpeg may use with this proxy, and nothing else. */
export const GATED = 'http,tcp,crypto';

const TIMEOUT_MS = 30_000;
const MAX_PLAYLIST = 8 * 1024 * 1024;
/** For each file or stream. About 15 seconds of a good picture. */
const READ_AHEAD = 16 * 1024 * 1024;

const MARK = '_tls.';
const SECURE = /https:\/\/([^/?#\s"'<>@]*@)?/gi;
// ffmpeg writes out the port it takes for the usual one.
const MARKED = /^http:\/\/([^/?#@]*@)?_tls\.([^/?#:]*)(?::80(?=[/?#]|$))?/i;

/** An https address, or a text with some in it, the way ffmpeg may have it. */
export const throughGate = (text: string) =>
	text.replace(SECURE, (_, user = '') => `http://${user}${MARK}`);
export const original = (address: string) =>
	address.replace(MARKED, (_, user = '', host) => `https://${user}${host}`);

/** Asks a server on the internet, at the address that was checked. */
export async function ask(
	url: URL,
	{
		method = 'GET',
		headers = {},
		body
	}: { method?: string; headers?: IncomingHttpHeaders; body?: Readable } = {}
): Promise<IncomingMessage> {
	const secure = url.protocol === 'https:';
	if (!secure && url.protocol !== 'http:') throw new Error('Only http and https work');
	const [host] = await publicAddresses(url.hostname);
	const name = url.hostname.replace(/^\[|\]$/g, '');
	return new Promise((resolve, reject) => {
		const request = (secure ? httpsRequest : httpRequest)(
			{
				host,
				port: url.port || (secure ? 443 : 80),
				...(secure && !isIP(name) && { servername: name }),
				method,
				path: url.pathname + url.search,
				headers: { ...headers, host: url.host }
			},
			resolve
		);
		request.setTimeout(TIMEOUT_MS, () => request.destroy(new Error('No answer in time')));
		request.on('error', reject);
		if (body) body.pipe(request);
		else request.end();
	});
}

/** Enough of the start to tell a playlist from a picture. */
async function startOf(answer: IncomingMessage): Promise<Buffer> {
	const chunks: Buffer[] = [];
	let size = 0;
	while (size < 64) {
		const chunk = answer.read() as Buffer | null;
		if (chunk) {
			chunks.push(chunk);
			size += chunk.length;
		} else if (answer.readableEnded || answer.destroyed) break;
		else {
			await new Promise<void>((resolve) => {
				const go = () => {
					for (const event of ['readable', 'end', 'close', 'error']) answer.off(event, go);
					resolve();
				};
				for (const event of ['readable', 'end', 'close', 'error']) answer.on(event, go);
			});
		}
	}
	return Buffer.concat(chunks);
}

async function pass(from: IncomingMessage, to: ServerResponse) {
	const url = new URL(original(from.url ?? ''));
	const headers: IncomingHttpHeaders = { ...from.headers, 'accept-encoding': 'identity' };
	delete headers['proxy-connection'];
	const answer = await ask(url, { method: from.method, headers, body: from });
	answer.on('error', () => to.destroy());
	to.on('close', () => answer.destroy());
	if (to.destroyed) return answer.destroy();

	const out: IncomingHttpHeaders = { ...answer.headers };
	for (const name of ['connection', 'keep-alive', 'transfer-encoding', 'trailer', 'upgrade']) {
		delete out[name];
	}
	// An address without a scheme takes the one of where it stands.
	const secure = url.protocol === 'https:';
	const rewrite = (text: string) =>
		throughGate(secure ? text.replace(/(^|["'>])(?=\/\/[^/])/gm, '$1https:') : text);
	if (out.location) out.location = rewrite(out.location);

	const start = await startOf(answer);
	const status = answer.statusCode ?? 502;
	if (!/^\uFEFF?\s*(#EXTM3U|<\?xml|<MPD)/.test(start.toString('utf8'))) {
		to.writeHead(status, out);
		to.write(start);
		// The player only takes what it needs next. Having more here gets it over
		// a connection that stops for a few seconds.
		answer.pipe(new PassThrough({ highWaterMark: READ_AHEAD })).pipe(to);
		return;
	}
	const chunks = [start];
	let size = start.length;
	for await (const chunk of answer) {
		size += (chunk as Buffer).length;
		if (size > MAX_PLAYLIST) throw new Error('The playlist is too big');
		chunks.push(chunk as Buffer);
	}
	const text = Buffer.from(rewrite(Buffer.concat(chunks).toString('utf8')));
	delete out['content-range'];
	delete out['accept-ranges'];
	to.writeHead(status === 206 ? 200 : status, { ...out, 'content-length': text.length });
	to.end(text);
}

function listen(): Promise<Server> {
	const server = createServer((from, to) => {
		pass(from, to).catch((error: { code?: string }) => {
			// Also when the answer makes no sense: nothing a server says may end the bot.
			if (to.headersSent) return to.destroy();
			to.writeHead(error.code === 'source_refused' || !URL.canParse(from.url ?? '') ? 403 : 502);
			to.end();
		});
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
