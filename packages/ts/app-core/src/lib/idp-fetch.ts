/**
 * `idpFetch` — the single authed-fetch chokepoint for slyng's local
 * identity-provider surface (consent, delegations, profile editing,
 * stories/posts/emoji/library authoring).
 *
 * Why not the WASM client: the IdP endpoints are syr-protocol REST — the
 * exact shapes a dedicated syr instance serves and syr's own frontend
 * consumes with plain fetch. Mirroring every IdP route through the Rust
 * client (plus a Tauri command each for native) would triple the surface
 * for endpoints whose contract is owned by the syr protocol, not by
 * slyng's Rust types. Instead the host registers a session-token
 * provider at boot (web: the WASM client's localStorage key; native: the
 * Tauri `session_token` command) and every IdP call flows through here
 * with `credentials: 'include'` + `Authorization: Bearer`.
 */

import { readable } from './api-errors.js';
import { apiUrl } from './host.js';

let _tokenProvider: (() => Promise<string | null> | string | null) | null = null;

/** Host apps register how to read the active session token at boot. */
export function setSessionTokenProvider(
	provider: () => Promise<string | null> | string | null
): void {
	_tokenProvider = provider;
}

async function sessionToken(): Promise<string | null> {
	if (!_tokenProvider) return null;
	try {
		return await _tokenProvider();
	} catch {
		return null;
	}
}

/**
 * Fetch an API path with session auth (cookie + Bearer when available).
 * `path` is relative to the API base (e.g. `/platform/delegations`).
 */
export async function idpFetch(path: string, init?: RequestInit): Promise<Response> {
	const token = await sessionToken();
	const headers = new Headers(init?.headers);
	if (token && !headers.has('Authorization')) {
		headers.set('Authorization', `Bearer ${token}`);
	}
	if (init?.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
		headers.set('Content-Type', 'application/json');
	}
	return fetch(apiUrl(path), {
		credentials: 'include',
		...init,
		headers
	});
}

/** A refused request. `body` is whatever the server sent with the refusal. */
export class RequestError extends Error {
	constructor(
		message: string,
		readonly status: number,
		readonly body: unknown
	) {
		super(message);
		this.name = 'RequestError';
	}
}

export async function requestError(res: Response): Promise<RequestError> {
	const body = (await res.json().catch(() => null)) as {
		message?: string;
		error_description?: string;
	} | null;
	const message = body?.message ?? body?.error_description ?? `Request failed (${res.status})`;
	return new RequestError(readable(message), res.status, body);
}

/** `idpFetch` + JSON parse + uniform error surface. */
export async function idpJson<T>(path: string, init?: RequestInit): Promise<T> {
	const res = await idpFetch(path, init);
	if (!res.ok) throw await requestError(res);
	const body = (await res.json().catch(() => null)) as T | null;
	if (body === null) throw new Error('Malformed response');
	return body;
}
