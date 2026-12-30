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
	const h = host.toLowerCase();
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
	return false;
}

function isPrivateV6(ip: string): boolean {
	const h = ip.toLowerCase();
	// Loopback + unique local addresses (RFC4193)
	if (h === '::1' || h === '::') return true;
	return h.startsWith('fc') || h.startsWith('fd');
}
