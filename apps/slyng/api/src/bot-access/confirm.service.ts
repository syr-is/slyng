import { HttpException, Injectable } from '@nestjs/common';
import { ConfirmationSchema, PASSWORD_REQUIRED, SIGN_IN_AGAIN } from '@slyng/types';
import type { AuthedUser } from '../auth/authed-request';
import { AuthService } from '../auth/auth.service';
import { CredentialsService } from '../idp/credentials.service';
import { KvService } from '../idp/kv.service';

const ATTEMPTS = 'confirm_attempts';
const MAX_WRONG = 8;
const WRONG_TTL_SECONDS = 15 * 60;
const FRESH_MS = 10 * 60 * 1000;

/**
 * Before something that a stolen session must not be able to do. Asks for the password
 * and the second factor. Somebody whose account is on another site has no password here,
 * and shows it by having signed in only just now.
 */
@Injectable()
export class ConfirmService {
	constructor(
		private readonly credentials: CredentialsService,
		private readonly auth: AuthService,
		private readonly kv: KvService
	) {}

	async check(user: AuthedUser, given: unknown): Promise<void> {
		const { has_password } = await this.credentials.security(user.did);
		if (!has_password) return this.assertFresh(user);

		const { password, second_factor } = ConfirmationSchema.safeParse(given).data ?? {};
		if (!password) throw refuse(PASSWORD_REQUIRED, 'Enter your password to confirm this');
		// Counted before checking, so guesses sent at the same time all count.
		const tries = await this.kv
			.countUp(ATTEMPTS, user.did, WRONG_TTL_SECONDS)
			.catch((err: Error) => {
				if (/conflict/i.test(err.message)) {
					throw new HttpException('One at a time. Try again.', 429);
				}
				throw err;
			});
		if (tries > MAX_WRONG) {
			throw new HttpException('Too many wrong passwords. Try again in 15 minutes.', 429);
		}
		try {
			await this.credentials.verify(user.did, password, second_factor);
		} catch (err) {
			const status = err instanceof HttpException ? err.getStatus() : 0;
			// The password was right, and only the second factor is missing or wrong. That
			// one counts its own guesses.
			if (status === 401) await this.kv.delete(ATTEMPTS, user.did);
			// The app asks for it again.
			if (status === 403) throw refuse(PASSWORD_REQUIRED, (err as Error).message);
			throw err;
		}
		await this.kv.delete(ATTEMPTS, user.did);
	}

	private async assertFresh({ session_id }: AuthedUser): Promise<void> {
		const session = session_id ? await this.auth.getSession(session_id) : null;
		const age = session ? Date.now() - new Date(session.created_at).getTime() : Infinity;
		if (!(age < FRESH_MS)) {
			throw refuse(
				SIGN_IN_AGAIN,
				'To confirm this, sign out and in again, then try within 10 minutes'
			);
		}
	}
}

const refuse = (code: string, message: string) =>
	new HttpException({ statusCode: 403, code, message }, 403);
