import { describeError } from '../common/describe-error';

const ATTEMPTS = 6;

/**
 * Two changes that touch the same rows at once: the database lets one through, and
 * takes back all of the other. Only for a single statement or a whole transaction.
 */
export async function retryOnConflict<T>(run: () => Promise<T>): Promise<T> {
	for (let attempt = 1; ; attempt++) {
		try {
			return await run();
		} catch (err) {
			if (attempt === ATTEMPTS || !/read or write conflict/i.test(describeError(err))) throw err;
			// Not all at the same moment again.
			await new Promise((done) => setTimeout(done, Math.random() * 20 * 2 ** attempt));
		}
	}
}
