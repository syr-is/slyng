import { GRANT_ERRORS, type GrantErrorCode } from '@slyng/key-trees';
import { refused, type Failure } from './core';
import type { PermissionName } from './permissions';

/** What went wrong, for telling errors apart in code. */
export type SlyngErrorCode =
	// Before or while connecting
	| 'bad_token'
	| 'wrong_environment'
	| 'insecure_url'
	| 'bad_url'
	| 'no_bot_api'
	| 'not_ready'
	| 'destroyed'
	// Answers from the server
	| 'invalid'
	| 'forbidden'
	| 'not_found'
	| 'conflict'
	| 'rate_limited'
	| 'too_many_calls'
	| 'unavailable'
	| 'timeout'
	| 'server_error'
	// From this package
	| 'already_answered'
	| 'not_answered'
	| 'upload_failed'
	| 'voice_unavailable'
	| 'native_unavailable'
	| 'no_key'
	| 'bad_key';

export class SlyngError extends Error {
	override readonly name: string = 'SlyngError';
	/** The API call that failed, such as `SendMessage`. */
	readonly call?: string;
	/** For `forbidden`: the permission that would have allowed it, when it is about one. */
	readonly missing?: PermissionName;

	constructor(
		readonly code: SlyngErrorCode,
		message: string,
		call?: string,
		missing?: PermissionName
	) {
		super(message);
		if (call) this.call = call;
		if (missing) this.missing = missing;
	}
}

/**
 * Something that couldn't be done for a person, or a request they refused. After
 * `grant_revoked` and `grant_expired` the grant is of no use anymore.
 */
export class GrantError extends SlyngError {
	override readonly name = 'GrantError';
	constructor(
		readonly grantCode: GrantErrorCode,
		code: SlyngErrorCode = 'forbidden',
		message: string = GRANT_ERRORS[grantCode].message,
		call?: string,
		/** More about what was wrong, for finding the mistake. */
		readonly reason?: string
	) {
		super(code, message, call);
	}
}

/** What the core says went wrong, as an error. */
export function toSlyngError(failure: Failure, call?: string): SlyngError {
	const { message, grantCode, reason, missing } = failure;
	const code = failure.code as SlyngErrorCode;
	return grantCode
		? new GrantError(grantCode as GrantErrorCode, code, message, call, reason)
		: new SlyngError(code, message, call, missing as PermissionName | undefined);
}

/** Runs something of the core, and throws what it refuses as a `SlyngError`. */
export function trying<T>(run: () => T): T {
	try {
		return run();
	} catch (error) {
		throw toSlyngError(refused(error));
	}
}
