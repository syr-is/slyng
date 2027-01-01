import { Agent, request } from 'node:http';

export interface ReplyLimits {
	/** Bytes of reply to take, at most. */
	maxReply?: number;
	/** Who the media proxy should count this against, as it can't tell by itself. */
	countFor?: string;
	/** A signed action, as base64url. */
	action?: string;
}

export interface HttpCall extends ReplyLimits {
	method: string;
	/** Sent as it is: nothing in it is resolved or cleaned up on the way. */
	path: string;
	body?: unknown;
}
export interface HttpReply {
	status: number;
	data: unknown;
}

const TIMEOUT_MS = 30_000;
const MAX_REPLY = 16 * 1024 * 1024;
const agent = new Agent({ keepAlive: true, maxSockets: 256 });

/**
 * Calls this same process over HTTP, so that a bot on gRPC passes exactly the
 * guards, checks and handlers it would pass otherwise. Only its credentials, its
 * own DID and a signed action, encoded, go along: nothing else a bot sends may end
 * up in a header.
 */
export function callApi(
	port: number,
	authorization: string,
	{ method, path, body, maxReply = MAX_REPLY, countFor, action }: HttpCall,
	signal?: AbortSignal
): Promise<HttpReply> {
	const payload = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
	return new Promise((resolve, reject) => {
		const req = request(
			{
				host: '127.0.0.1',
				port,
				method,
				path: `/api${path}`,
				agent,
				signal,
				timeout: TIMEOUT_MS,
				headers: {
					authorization,
					accept: 'application/json',
					...(action && { 'syr-action': action }),
					...(countFor && { 'x-forwarded-for': countFor }),
					...(payload && {
						'content-type': 'application/json',
						'content-length': payload.length
					})
				}
			},
			(res) => {
				const chunks: Buffer[] = [];
				let size = 0;
				res.on('data', (chunk: Buffer) => {
					size += chunk.length;
					if (size > maxReply) req.destroy(new Error('The reply is too big'));
					else chunks.push(chunk);
				});
				res.on('error', reject);
				res.on('end', () =>
					resolve({ status: res.statusCode ?? 500, data: parse(Buffer.concat(chunks)) })
				);
			}
		);
		req.on('timeout', () => req.destroy(new Error('No reply in time')));
		req.on('error', reject);
		req.end(payload);
	});
}

function parse(bytes: Buffer): unknown {
	try {
		return JSON.parse(bytes.toString('utf8'));
	} catch {
		return null;
	}
}
