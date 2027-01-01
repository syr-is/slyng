import { Injectable, Logger } from '@nestjs/common';
import { ACTION_HEADER, callFromHeader } from '@slyng/key-trees';
import type { AuthedRequest } from '../auth/authed-request';
import { describeError } from '../common/describe-error';
import { GrantError } from './grant-error';
import { GrantsService, type Accepted, type Doing } from './grants.service';

/**
 * Asked by whoever does something, once they know exactly what it is and right
 * before they do it. Null if nobody can sign for this person. Throws if there is
 * a signature and it's wrong.
 */
export type Sign = (doing: Doing) => Promise<Accepted | null>;

/** Who signs what people do: their own device, or the site if that has no key. */
@Injectable()
export class SigningService {
	private readonly logger = new Logger(SigningService.name);

	private readonly accepted = new WeakMap<AuthedRequest, Accepted>();

	constructor(private readonly grants: GrantsService) {}

	/** What a bot signed was checked before the request went on. See `ActingService`. */
	keep(request: AuthedRequest, accepted: Accepted): void {
		this.accepted.set(request, accepted);
	}
	keptOf(request: AuthedRequest): Accepted | undefined {
		return this.accepted.get(request);
	}

	for(request: AuthedRequest): Sign | undefined {
		const accepted = this.keptOf(request);
		if (accepted) return () => Promise.resolve(accepted);
		const { user, headers } = request;
		if (!user || user.bot) return undefined;
		const { did, session_id } = user;
		const header = headers[ACTION_HEADER.toLowerCase()];
		return async (doing) => {
			if (header !== undefined) {
				if (typeof header !== 'string' || !session_id) {
					throw new GrantError('action_invalid', 'bad_format');
				}
				return this.grants.accept(callFromHeader(header), { did, session_id }, doing);
			}
			try {
				return await this.grants.signFor(did, doing);
			} catch (err) {
				// People can always write, also without a signature.
				this.logger.warn(`Not signed: ${describeError(err)}`);
				return null;
			}
		};
	}
}
