/** Why something that someone else allowed can't be done. The codes are part of the specification. */
export const GRANT_ERRORS = {
	grant_revoked: { grpc: 'PERMISSION_DENIED', message: 'This permission was ended' },
	grant_expired: { grpc: 'PERMISSION_DENIED', message: 'This permission has run out' },
	grant_not_found: { grpc: 'UNAUTHENTICATED', message: "This site doesn't know this permission" },
	grant_wrong_site: { grpc: 'PERMISSION_DENIED', message: 'This permission is for another site' },
	ability_missing: { grpc: 'PERMISSION_DENIED', message: "The permission doesn't cover this" },
	person_not_allowed: {
		grpc: 'PERMISSION_DENIED',
		message: "The person can't do this either"
	},
	server_not_allowed: {
		grpc: 'PERMISSION_DENIED',
		message: "This server doesn't let this bot act for members"
	},
	status_unknown: {
		grpc: 'UNAVAILABLE',
		message: "Couldn't check the permission. Try again later"
	},
	request_refused: { grpc: 'PERMISSION_DENIED', message: 'The person said no' },
	action_invalid: { grpc: 'INVALID_ARGUMENT', message: "The signature doesn't fit what was sent" },
	action_repeated: { grpc: 'ALREADY_EXISTS', message: 'This was already done. Sign it again' }
} as const;
export type GrantErrorCode = keyof typeof GRANT_ERRORS;
