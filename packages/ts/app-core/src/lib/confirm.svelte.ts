import { PASSWORD_REQUIRED, type Confirmation } from '@slyng/types';
import { RequestError } from './idp-fetch.js';
import { SecondFactorCancelled, withSecondFactor } from './second-factor.svelte';

interface Question {
	message: string;
	/** Null means they backed out. */
	answer: (password: string | null) => void;
}
let question = $state.raw<Question | null>(null);

/** What `<PasswordDialog>` should be asking right now. */
export const getPasswordQuestion = () => question;

/**
 * Run a request that may want to know that it is really them. If the server asks for the
 * password, so does the app, and the request is sent again with it.
 */
export async function withConfirm<T>(
	send: (more: { confirm?: Confirmation }) => Promise<T>
): Promise<T> {
	let password: string | null = null;
	try {
		for (;;) {
			try {
				return await withSecondFactor((proof) =>
					send(password ? { confirm: { password, ...proof } } : {})
				);
			} catch (err) {
				const refusal = err instanceof RequestError ? err : null;
				if ((refusal?.body as { code?: string } | null)?.code !== PASSWORD_REQUIRED) throw err;
				password = await new Promise<string | null>((answer) => {
					question = { message: refusal?.message ?? '', answer };
				});
				question = null;
				if (!password) throw new SecondFactorCancelled();
			}
		}
	} finally {
		question = null;
	}
}
