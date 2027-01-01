import { status, type ServiceError } from '@grpc/grpc-js';
import type { PermissionName } from './permissions';

/** What went wrong, for telling errors apart in code. */
export type SlyngErrorCode =
	// Before or while connecting
	| 'bad_token'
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
	| 'voice_unavailable';

const CODES: Partial<Record<status, SlyngErrorCode>> = {
	[status.CANCELLED]: 'destroyed',
	[status.INVALID_ARGUMENT]: 'invalid',
	[status.OUT_OF_RANGE]: 'invalid',
	[status.FAILED_PRECONDITION]: 'invalid',
	[status.DEADLINE_EXCEEDED]: 'timeout',
	[status.NOT_FOUND]: 'not_found',
	[status.ALREADY_EXISTS]: 'conflict',
	[status.ABORTED]: 'conflict',
	[status.PERMISSION_DENIED]: 'forbidden',
	[status.RESOURCE_EXHAUSTED]: 'rate_limited',
	[status.UNIMPLEMENTED]: 'no_bot_api',
	[status.UNAVAILABLE]: 'unavailable',
	[status.UNAUTHENTICATED]: 'bad_token'
};

const MESSAGES: Partial<Record<SlyngErrorCode, string>> = {
	no_bot_api:
		"This server has no bot API, or not this part of it. Check the url and the server's version",
	bad_token: 'The token was not accepted. It may be wrong or revoked',
	timeout: 'The server took too long to answer'
};

export class SlyngError extends Error {
	override readonly name = 'SlyngError';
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

/** Never carries the original along: that one knows about the request. */
export function toSlyngError(error: ServiceError, token: string, call?: string): SlyngError {
	// Said in so many words when the kind of refusal isn't enough to go by.
	const exactly = error.metadata?.get('error-code')[0];
	const code = exactly === 'too_many_calls' ? exactly : (CODES[error.code] ?? 'server_error');
	let said = (error.details || 'The server had a problem').replaceAll(token, '[token]');
	// grpc's own words for this are hard to read.
	if (said.startsWith('No connection established')) {
		const why = /Last error: (?:Error: )?(.*?)\.? *(?:Resolution note:|$)/.exec(said)?.[1];
		said = `The server can't be reached${why ? `: ${why}` : ''}`;
	}
	const missing = error.metadata?.get('missing-permission')[0] as PermissionName | undefined;
	return new SlyngError(code, MESSAGES[code] ?? said, call, missing);
}
