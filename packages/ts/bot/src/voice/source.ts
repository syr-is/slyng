/**
 * Decides what the player may open. Someone in a chat may have picked the
 * address, and ffmpeg would open anything: files, this computer's own
 * services, other machines at home.
 */

import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PlayerError } from './player-error';

export interface SourceRules {
	/** Allow paths and `file:` addresses. Only for what the bot itself picks. */
	allowFiles?: boolean;
	/** Allow addresses on this computer and the network it is in. */
	allowLocal?: boolean;
}

const notPublic = new BlockList();
for (const [net, bits] of [
	['0.0.0.0', 8],
	['10.0.0.0', 8],
	['100.64.0.0', 10],
	['127.0.0.0', 8],
	['169.254.0.0', 16],
	['172.16.0.0', 12],
	['192.0.0.0', 24],
	['192.0.2.0', 24],
	['192.88.99.0', 24],
	['192.168.0.0', 16],
	['198.18.0.0', 15],
	['198.51.100.0', 24],
	['203.0.113.0', 24],
	['224.0.0.0', 4],
	['240.0.0.0', 4]
] as const) {
	notPublic.addSubnet(net, bits, 'ipv4');
}
// Only 2000::/3 is handed out to the public internet, and parts of that wrap
// an IPv4 address or are for examples.
const global6 = new BlockList();
global6.addSubnet('2000::', 3, 'ipv6');
notPublic.addSubnet('2001::', 23, 'ipv6');
notPublic.addSubnet('2001:db8::', 32, 'ipv6');
notPublic.addSubnet('2002::', 16, 'ipv6');
notPublic.addSubnet('3fff::', 20, 'ipv6');

export function isPublicAddress(address: string): boolean {
	const family = isIP(address);
	if (family === 4) return !notPublic.check(address, 'ipv4');
	if (family === 6) return global6.check(address, 'ipv6') && !notPublic.check(address, 'ipv6');
	return false;
}

/** The addresses of a host. Throws if any of them isn't on the internet. */
export async function publicAddresses(host: string): Promise<string[]> {
	const name = host.replace(/^\[|\]$/g, '');
	const found = isIP(name)
		? [name]
		: (
				await lookup(name, { all: true }).catch(() => {
					throw new PlayerError('source_failed', `There is no server called ${name}`);
				})
			).map(({ address }) => address);
	if (!found.length || !found.every(isPublicAddress)) {
		throw new PlayerError('source_refused', 'Addresses on the local network are not allowed');
	}
	// Not every home has IPv6.
	return found.sort((a, b) => isIP(a) - isIP(b));
}

/** Checked, and in a form ffmpeg can't take for anything else. */
export async function checkSource(
	source: string | URL,
	{ allowFiles = false, allowLocal = false }: SourceRules = {}
): Promise<{ input: string; remote: boolean }> {
	const text = String(source).trim();
	// One letter is a Windows drive.
	const scheme = /^([a-z][a-z0-9+.-]+):/i.exec(text)?.[1].toLowerCase();
	if (!scheme || scheme === 'file') {
		if (!allowFiles) {
			throw new PlayerError('source_refused', 'Playing files is not allowed, only web addresses');
		}
		if (!text) throw new PlayerError('source_refused', 'There is nothing to play');
		const path = scheme ? fileURLToPath(text) : resolve(text);
		return { input: `file:${path}`, remote: false };
	}
	if (scheme !== 'http' && scheme !== 'https') {
		throw new PlayerError('source_refused', `Only http and https addresses work, not ${scheme}`);
	}
	if (!URL.canParse(text)) throw new PlayerError('source_refused', 'This is not a web address');
	const url = new URL(text);
	if (!allowLocal) await publicAddresses(url.hostname);
	return { input: url.href, remote: true };
}
