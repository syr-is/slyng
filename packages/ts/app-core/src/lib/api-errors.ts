/** A refusal from the API, carrying the sentence the server wrote for people. */
export class ApiError extends Error {
	constructor(
		message: string,
		readonly status?: number
	) {
		super(message);
		this.name = 'ApiError';
	}
}

/**
 * The Rust client reports failures as plain strings, on the web and in Tauri.
 * Every caller checks `err instanceof Error` to decide whether there is a
 * message worth showing, so turn them into one.
 */
export function toApiError(err: unknown): unknown {
	if (typeof err !== 'string') return err;
	const refusal = /^API returned status (\d+): ([\s\S]*)$/.exec(err);
	return refusal ? new ApiError(refusal[2], Number(refusal[1])) : new ApiError(err);
}

/** Wrap every method of a `{ namespace: { method } }` client with `toApiError`. */
export function withApiErrors<T extends object>(client: T): T {
	const wrap = (value: unknown): unknown => {
		if (typeof value === 'function') {
			return (...args: unknown[]) => {
				const result = value(...args);
				return result instanceof Promise
					? result.catch((err: unknown) => Promise.reject(toApiError(err)))
					: result;
			};
		}
		if (value && Object.getPrototypeOf(value) === Object.prototype) {
			return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, wrap(v)]));
		}
		return value;
	};
	return wrap(client) as T;
}
