import { ConflictException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';

/** Calls one bot can be in at once on this site. */
export function maxBotCalls(config: ConfigService): number {
	const max = Math.floor(Number(config.get('BOT_MAX_CALLS') || 25));
	return max >= 1 ? max : 25;
}

/** A refusal that programs can read too: `code` says which one it is. */
export class TooManyCalls extends ConflictException {
	constructor(readonly limit: number) {
		super({
			statusCode: 409,
			error: 'Conflict',
			code: 'too_many_calls',
			message: `A bot can be in ${limit} calls at once on this site`
		});
	}
}
