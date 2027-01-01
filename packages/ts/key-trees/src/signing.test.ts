import { describe, expect, it } from 'vitest';
import { memberBody, messageBody } from './signing.js';

describe('what is signed about a message', () => {
	it('is the same for one answer as for a list with one', () => {
		const one = messageBody({ content: 'Yes', reply_to: 'message:a' });
		expect(one).toEqual(messageBody({ content: 'Yes', reply_to: ['message:a'] }));
		expect(one).toMatchObject({ kind: 'send', content: 'Yes', reply_to: ['message:a'] });
	});

	it('is only the encrypted text if there is one', () => {
		const encrypted = { epoch: 1, text: 'c2VhbGVk' };
		const body = messageBody({ encrypted, content: '' } as never, { edits: 'sha256-a' });
		expect(body).toEqual({ kind: 'edit', encrypted, edits: 'sha256-a' });
	});
});

it('what is signed about a member always names the same things', () => {
	expect(memberBody('unban')).toEqual(
		memberBody('unban', { reason: undefined, seconds: undefined, delete_seconds: undefined })
	);
	expect(memberBody('timeout', { seconds: 60, reason: 'Loud' })).toMatchObject({
		kind: 'timeout',
		seconds: 60,
		reason: 'Loud',
		delete_seconds: null
	});
});
