/** Reads `.m3u` lists of channels, as they are found in the wild. */

import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import { ask } from './gate';

interface Answer {
	/** After any redirects. */
	url: string;
	status: number;
	body: Readable;
}

export interface PlaylistEntry {
	name: string;
	/** Where it is, or relative to where the list came from if we don't know that. */
	url: string;
	group: string;
	logo: string;
	/** The `tvg-id`, which programme guides go by. */
	id: string;
}

export interface PlaylistOptions {
	/** Gives up on bigger lists. Default 64 MB. */
	maxBytes?: number;
	/** Allow addresses on this computer and its network. Only for ones you picked yourself. */
	allowLocal?: boolean;
	/** Fetches the list instead. Then nothing about the address is checked. */
	fetch?: typeof fetch;
	timeoutMs?: number;
}

/** Tags that only the parts of one stream have, never a list of channels. */
const HLS =
	/^#EXT-X-(TARGETDURATION|MEDIA-SEQUENCE|STREAM-INF|I-FRAME-STREAM-INF|MEDIA:|MAP:|PART-INF|PLAYLIST-TYPE)/m;

/**
 * Whether this is one stream in HLS form, which goes to the player as a whole.
 * Both kinds are called `.m3u8`, so the name doesn't tell.
 */
export function isHls(text: string): boolean {
	return HLS.test(text);
}

// Starts only where a name does, or one long word would take forever.
const ATTRIBUTE = /(?<![a-z0-9_-])([a-z0-9_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s,"']+))/gi;

/** The name comes after the first comma that isn't inside quotes. */
function splitInfo(line: string): [attributes: string, name: string] {
	let quote = '';
	for (let at = 0; at < line.length; at++) {
		const char = line[at];
		if (quote) {
			if (char === quote) quote = '';
		} else if (
			char === '"' ||
			(char === "'" && /=\s*$/.test(line.slice(Math.max(0, at - 9), at)))
		) {
			// Only as the start of a value, since names have apostrophes.
			quote = char;
		}
		if (!quote && char === ',') return [line.slice(0, at), line.slice(at + 1)];
	}
	// A quote that never ends: the name is after the last comma, most likely.
	const at = line.lastIndexOf(',');
	return at < 0 ? [line, ''] : [line.slice(0, at), line.slice(at + 1)];
}

function attributesOf(text: string): Record<string, string> {
	const found: Record<string, string> = {};
	for (const [, key, double, single, bare] of text.matchAll(ATTRIBUTE)) {
		found[key.toLowerCase()] = (double ?? single ?? bare ?? '').trim();
	}
	return found;
}

/** Never anything but the path, as the rest can have passwords in it. */
function lastPart(url: string): string {
	const [path] = url.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i, '').split(/[?#]/);
	const part = path.replace(/\/+$/, '').split('/').pop()!;
	try {
		return decodeURIComponent(part);
	} catch {
		return part;
	}
}

function parse(text: string, base?: string): PlaylistEntry[] {
	const entries: PlaylistEntry[] = [];
	let info: Partial<PlaylistEntry> = {};
	let group = '';
	for (const raw of text.split(/\r\n|\n|\r/)) {
		const line = raw.replace(/^\uFEFF/, '').trim();
		if (!line) continue;
		if (/^#EXTINF:/i.test(line)) {
			const [head, name] = splitInfo(line.slice(8));
			const tags = attributesOf(head);
			info = {
				name: name.trim() || tags['tvg-name'],
				group: tags['group-title'],
				logo: tags['tvg-logo'] ?? tags.logo,
				id: tags['tvg-id']
			};
			group = '';
		} else if (/^#EXTGRP:/i.test(line)) {
			group = line.slice(8).trim();
		} else if (!line.startsWith('#')) {
			const url = base && URL.canParse(line, base) ? new URL(line, base).href : line;
			entries.push({
				name: info.name || lastPart(line) || 'Unnamed channel',
				url,
				group: info.group || group,
				logo: info.logo || '',
				id: info.id || ''
			});
			info = {};
			group = '';
		}
	}
	return entries;
}

/** Follows redirects itself, as each of them could lead to the local network. */
async function open(address: string, signal: AbortSignal): Promise<Answer> {
	let url = new URL(address);
	for (let hops = 0; hops < 10; hops++) {
		const { username, password } = url;
		const login = [username, password].map(decodeURIComponent).join(':');
		const answer = await ask(url, {
			headers: {
				'accept-encoding': 'identity',
				'user-agent': 'slyng-bot',
				...(username && { authorization: `Basic ${Buffer.from(login).toString('base64')}` })
			}
		});
		signal.addEventListener('abort', () => answer.destroy(signal.reason as Error));
		const { statusCode: status = 0 } = answer;
		if (status < 300 || status >= 400 || !answer.headers.location) {
			return { url: url.href, status, body: answer };
		}
		answer.destroy();
		url = new URL(answer.headers.location, url);
	}
	throw new Error('The playlist could not be loaded: too many redirects');
}

async function download(url: string, options: PlaylistOptions): Promise<[string, string]> {
	const { maxBytes = 64 * 1024 * 1024, timeoutMs = 60_000, allowLocal } = options;
	const signal = AbortSignal.timeout(timeoutMs);
	let answer: Answer;
	if (options.fetch || allowLocal) {
		const { status, body, url: final } = await (options.fetch ?? fetch)(url, { signal });
		answer = {
			url: final || url,
			status,
			body: body ? Readable.fromWeb(body as ReadableStream) : Readable.from([])
		};
	} else answer = await open(url, signal);
	if (answer.status < 200 || answer.status > 299) {
		answer.body.destroy();
		throw new Error(`The playlist could not be loaded: the server answered ${answer.status}`);
	}
	const chunks: Uint8Array[] = [];
	let size = 0;
	for await (const chunk of answer.body) {
		size += chunk.length;
		if (size > maxBytes) throw new Error(`The playlist is bigger than ${maxBytes} bytes`);
		chunks.push(chunk);
	}
	return [new TextDecoder().decode(Buffer.concat(chunks)), answer.url];
}

/**
 * Takes the text of a list, or the address to load it from. Lists have
 * whatever their makers put in them, so pass the addresses on to the player
 * without `allowLocal` unless the list is your own. An address on the local
 * network is refused, unless you allow it here as well.
 *
 * Throws for a single HLS stream, which is something to play, not a list.
 */
export async function parsePlaylist(
	source: string | URL,
	options: PlaylistOptions = {}
): Promise<PlaylistEntry[]> {
	const address = source instanceof URL || /^\s*https?:\/\/\S+\s*$/i.test(source);
	const [text, url] = address
		? await download(String(source).trim(), options)
		: [String(source), undefined];
	if (isHls(text))
		throw new Error('This is a single stream, not a list of channels. Play it as it is');
	if (url && /^\s*(<!doctype|<html)/i.test(text)) {
		throw new Error('This is a web page, not a playlist');
	}
	return parse(text, url);
}
