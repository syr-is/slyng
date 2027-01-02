import { lookup as resolve } from 'node:dns';
import { request as requestHttp } from 'node:http';
import { request as requestHttps } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { isPublicHost } from './public-host';

/** Reserved for other uses, or a way to write an IPv4 address inside an IPv6 one. */
const RESERVED = new BlockList();
for (const [net, bits] of [
	['192.0.0.0', 24],
	['192.0.2.0', 24],
	['192.88.99.0', 24],
	['198.18.0.0', 15],
	['198.51.100.0', 24],
	['203.0.113.0', 24]
] as const) {
	RESERVED.addSubnet(net, bits, 'ipv4');
}
for (const [net, bits] of [
	['2001::', 23],
	['2001:db8::', 32],
	['2002::', 16]
] as const) {
	RESERVED.addSubnet(net, bits, 'ipv6');
}

/** Whether one address, as DNS gave it, may be called. */
export function mayCall(ip: string, allowPrivate: boolean): boolean {
	const kind = isIP(ip);
	if (!kind || !isPublicHost(ip, allowPrivate)) return false;
	if (allowPrivate) return true;
	// Only 2000::/3 is in use on the internet.
	if (kind === 6 && !/^[23][0-9a-f]{3}:/i.test(ip)) return false;
	return !RESERVED.check(ip, kind === 4 ? 'ipv4' : 'ipv6');
}

/** Gives Node only addresses that were checked, so what is called can't differ from it. */
const checkedLookup =
	(allowPrivate: boolean): LookupFunction =>
	(host, options, callback) =>
		resolve(host, { ...options, all: true }, (err, found) => {
			if (err) return callback(err, '');
			const [first] = found;
			if (!first || found.some(({ address }) => !mayCall(address, allowPrivate))) {
				return callback(new Error(`${host} is not an address to call`), '');
			}
			if (options.all) callback(null, found);
			else callback(null, first.address, first.family);
		});

/**
 * Sends a form, or bytes with `headers` that say what they are, to an address that
 * a stranger gave us, and says with which status it answered. Never follows a
 * redirect and doesn't read the answer.
 */
export function postPublic(
	url: URL,
	content: Record<string, string> | Buffer,
	{
		allowPrivate,
		timeoutMs = 10_000,
		headers = { 'Content-Type': 'application/x-www-form-urlencoded' }
	}: { allowPrivate: boolean; timeoutMs?: number; headers?: Record<string, string> }
): Promise<number> {
	const body = Buffer.isBuffer(content)
		? content
		: Buffer.from(new URLSearchParams(content).toString());
	return new Promise((done, fail) => {
		// An address instead of a name isn't looked up, so it is checked here.
		const literal = url.hostname.replace(/^\[|\]$/g, '');
		if (
			!isPublicHost(url.hostname, allowPrivate) ||
			(isIP(literal) && !mayCall(literal, allowPrivate))
		) {
			return fail(new Error(`${url.host} is not an address to call`));
		}
		const send = url.protocol === 'https:' ? requestHttps : requestHttp;
		const req = send(
			url,
			{
				method: 'POST',
				// A connection from before would skip the check.
				agent: false,
				lookup: checkedLookup(allowPrivate),
				// For all of it, however slowly it comes.
				signal: AbortSignal.timeout(timeoutMs),
				headers: { ...headers, 'Content-Length': body.length }
			},
			(res) => {
				done(res.statusCode ?? 0);
				res.destroy();
			}
		);
		req.on('error', fail);
		req.end(body);
	});
}
