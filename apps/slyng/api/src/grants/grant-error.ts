import { HttpException } from '@nestjs/common';
import { GRANT_ERRORS, type GrantErrorCode } from '@slyng/key-trees';
import type { InvalidReason, Result } from '@slyng/key-trees/verify';

const HTTP: Partial<Record<GrantErrorCode, number>> = {
	status_unknown: 503,
	action_invalid: 400,
	action_repeated: 409
};

/** Why something wasn't done for someone. `code` is for programs, `reason` for finding the mistake. */
export class GrantError extends HttpException {
	constructor(
		readonly code: GrantErrorCode,
		readonly reason?: string
	) {
		const statusCode = HTTP[code] ?? 403;
		super({ statusCode, code, message: GRANT_ERRORS[code].message, reason }, statusCode);
	}
}

const CODES: Partial<Record<InvalidReason, GrantErrorCode>> = {
	expired: 'grant_expired',
	not_started: 'grant_expired',
	ability_missing: 'ability_missing',
	wrong_server: 'ability_missing',
	wrong_site: 'grant_wrong_site',
	// The root key that approved this site isn't the one that counts now.
	root_replaced: 'grant_revoked',
	not_the_root: 'grant_revoked',
	bad_rotation: 'grant_revoked'
};

/** What a result that isn't good enough to act on means for the caller. */
export function problemWith(result: Result): GrantError {
	if (result.result === 'revoked') return new GrantError('grant_revoked');
	if (result.result === 'expired') return new GrantError('grant_expired');
	if (result.result === 'invalid') {
		return new GrantError(CODES[result.reason] ?? 'action_invalid', result.reason);
	}
	return new GrantError('status_unknown');
}
