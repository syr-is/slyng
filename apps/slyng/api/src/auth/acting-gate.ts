import { Injectable, SetMetadata, type ExecutionContext } from '@nestjs/common';
import type { CallName } from '@slyng/key-trees';
import type { AuthedUser } from './authed-request';

export const SIGNABLE_KEY = 'signable';
/**
 * Bots can do this for someone who allowed it, with a signed action. Routes without
 * this can't be used for anyone, whatever they agreed to.
 */
export const Signable = (call: CallName) => SetMetadata(SIGNABLE_KEY, call);

type Check = (context: ExecutionContext, botDid: string, header: string) => Promise<AuthedUser>;

/**
 * Who a bot's request counts as, if it came with a signed action. `AuthGuard` asks,
 * and the grants, which need the guards themselves, answer.
 */
@Injectable()
export class ActingGate {
	private check?: Check;

	answerWith(check: Check): void {
		this.check = check;
	}
	admit(...request: Parameters<Check>): Promise<AuthedUser> {
		if (!this.check) throw new Error('Nothing checks signed actions yet');
		return this.check(...request);
	}
}
