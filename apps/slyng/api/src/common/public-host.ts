import { isIP } from 'node:net';
import type { ConfigService } from '@nestjs/config';

/** Whether this server may call private addresses. Never in production by default. */
export function privateHostsAllowed(config: ConfigService): boolean {
	const explicit = config.get<string>('PROXY_ALLOW_PRIVATE_IPS');
	return explicit != null
		? explicit === 'true' || explicit === '1'
		: config.get<string>('NODE_ENV', 'development') !== 'production';
}

/** Whether an address someone gave us is safe for the server to call. */
export function isPublicHost(host: string, allowPrivate: boolean): boolean {
	// URLs keep IPv6 addresses in brackets.
	const h = host.toLowerCase().replace(/^\[|\]$|\.$/g, '');
	// slyng's own docker-internal service names — always blocked
	// (minio = current object store; seaweedfs kept for the fallback provider)
	if (
		h === 'slyng-surrealdb' ||
		h === 'slyng-minio' ||
		h === 'minio' ||
		h === 'slyng-seaweedfs' ||
		h === 'seaweedfs'
	)
		return false;

	// `localhost` resolves to 127.0.0.1 / ::1 — same rules as loopback
	if (h === 'localhost' || h.endsWith('.localhost')) return allowPrivate;

	const ipKind = isIP(h);
	if (ipKind === 4) {
		if (isAlwaysBlockedV4(h)) return false;
		if (isPrivateV4(h)) return allowPrivate;
		return true;
	}
	if (ipKind === 6) {
		if (isAlwaysBlockedV6(h)) return false;
		if (isPrivateV6(h)) return allowPrivate;
		return true;
	}

	// Names without a dot are other containers or machines on the local network.
	if (!h.includes('.')) return allowPrivate;

	// Hostname — DNS resolution + rebinding pinning deferred.
	return true;
}

/** IP ranges we refuse even in `allowPrivate` dev mode. */
function isAlwaysBlockedV4(ip: string): boolean {
	const parts = ip.split('.').map((n) => parseInt(n, 10));
	if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return true;
	const [a, b] = parts;
	if (a === 169 && b === 254) return true; // link-local / cloud metadata
	if (a === 0) return true;
	if (a >= 224) return true; // multicast + reserved
	return false;
}

/** Loopback + RFC1918 + CGNAT — gated by `allowPrivate`. */
function isPrivateV4(ip: string): boolean {
	const parts = ip.split('.').map((n) => parseInt(n, 10));
	if (parts.length !== 4) return false;
	const [a, b] = parts;
	if (a === 127) return true; // loopback
	if (a === 10) return true;
	if (a === 172 && b >= 16 && b <= 31) return true;
	if (a === 192 && b === 168) return true;
	if (a === 100 && b >= 64 && b <= 127) return true;
	return false;
}

function isAlwaysBlockedV6(ip: string): boolean {
	const h = ip.toLowerCase();
	if (h.startsWith('fe80:')) return true; // link-local
	if (h.startsWith('ff')) return true; // multicast
	if (h.startsWith('::ffff:')) return true; // an IPv4 address in disguise
	return false;
}

function isPrivateV6(ip: string): boolean {
	const h = ip.toLowerCase();
	// Loopback + unique local addresses (RFC4193)
	if (h === '::1' || h === '::') return true;
	return h.startsWith('fc') || h.startsWith('fd');
}

/**
 * Fetches an address someone gave us, checking every redirect as well: a
 * harmless one can point at a private one. `check` gives the address to really
 * call, or null to refuse.
 */
export async function fetchChecked(
	target: URL,
	init: RequestInit,
	check: (url: URL) => URL | null
): Promise<Response> {
	let url = target;
	for (let hops = 0; hops < 5; hops++) {
		const allowed = check(url);
		if (!allowed) throw new Error(`${url.host} is not an address to call`);
		const res = await fetch(allowed, { ...init, redirect: 'manual' });
		const next = res.status >= 300 && res.status < 400 && res.headers.get('location');
		if (!next) return res;
		await res.body?.cancel();
		url = new URL(next, url);
	}
	throw new Error('Too many redirects');
}

/** The usual check, for addresses that are never our own. */
export const publicOnly = (allowPrivate: boolean) => (url: URL) =>
	/^https?:$/.test(url.protocol) && isPublicHost(url.hostname, allowPrivate) ? url : null;
