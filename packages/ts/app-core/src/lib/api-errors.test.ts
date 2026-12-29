import { describe, expect, it } from 'vitest';
import { ApiError, withApiErrors } from './api-errors';

describe('withApiErrors', () => {
	const client = withApiErrors({
		channels: {
			send: (fail: boolean) =>
				fail
					? Promise.reject('API returned status 429: Slow mode is on. Try again in 9s.')
					: Promise.resolve('sent')
		},
		base: () => 'sync'
	});

	it('passes results through', async () => {
		expect(await client.channels.send(false)).toBe('sent');
		expect(client.base()).toBe('sync');
	});

	it("turns the client's strings into errors that keep the server's words", async () => {
		const err = await client.channels.send(true).catch((e) => e);
		expect(err).toBeInstanceOf(ApiError);
		expect(err).toMatchObject({
			status: 429,
			message: 'Slow mode is on. Try again in 9s.'
		});
	});
});
