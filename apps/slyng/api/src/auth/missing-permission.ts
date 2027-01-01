import { ForbiddenException } from '@nestjs/common';
import type { PermissionName } from '@slyng/types';

/** A refusal that programs can read too: `missing` names the permission. */
export class MissingPermission extends ForbiddenException {
	constructor(
		readonly missing: PermissionName,
		message = `${missing} required`
	) {
		super({ statusCode: 403, error: 'Forbidden', message, missing });
	}
}
