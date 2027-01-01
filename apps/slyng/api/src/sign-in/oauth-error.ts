import { HttpException } from '@nestjs/common';

/** The names are those of OAuth and OpenID Connect, listed in the specification. */
export type OAuthErrorCode =
	| 'access_denied'
	| 'invalid_request'
	| 'invalid_scope'
	| 'unsupported_response_type'
	| 'unsupported_grant_type'
	| 'invalid_client'
	| 'invalid_grant'
	| 'invalid_token'
	| 'login_required'
	| 'consent_required'
	| 'temporarily_unavailable';

/** An answer to the website's own server, in the form that OAuth wants. */
export class OAuthError extends HttpException {
	constructor(
		status: number,
		readonly error: OAuthErrorCode,
		error_description: string
	) {
		super({ error, error_description }, status);
	}
}
