import type { Request } from 'express';

/**
 * The shape `AuthGuard` attaches to the request after validating the
 * `slyng_session` cookie. Kept in one place so controllers can type `@Req()`
 * instead of falling back to `any` — a plain `express.Request` has no `user`,
 * which is why those sites were casting.
 *
 * `user` is optional because `@Public()` routes run without the guard.
 */
export interface AuthedUser {
	/** DID; `id` and `did` are the same value, both kept for existing callers. */
	id: string;
	did: string;
	/** Signed in with a bot token rather than a session. */
	bot?: boolean;
	/** Which one. The ID of its record, not the token. */
	token_id?: string;
	/** The session behind this request. A credential: never send it back. */
	session_id?: string;
	delegate_public_key?: string;
	platform_token?: string;
	syr_instance_url?: string;
}

export type AuthedRequest = Request & { user?: AuthedUser };
