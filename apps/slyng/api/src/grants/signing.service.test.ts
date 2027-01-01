import { ACTION_HEADER } from '@slyng/key-trees';
import { describe, expect, it, vi } from 'vitest';
import type { AuthedRequest } from '../auth/authed-request';
import { markOf } from './mark-of';
import { SigningService } from './signing.service';

const doing = { action: 'messages.send', target: { channel: 'channel:a' }, body: null };
const user = { did: 'did:syr:zQmInes', session_id: 'session' };
const call = Buffer.from(JSON.stringify({ action: { nonce: 'a' }, salt: null })).toString(
	'base64url'
);

function world() {
	const grants = {
		accept: vi.fn().mockResolvedValue({ holder_kind: 'device' }),
		signFor: vi.fn().mockResolvedValue({ holder_kind: 'site' })
	};
	const signing = new SigningService(grants as never);
	const sign = (who: object | undefined, header?: string) =>
		signing.for({
			user: who,
			headers: header === undefined ? {} : { [ACTION_HEADER.toLowerCase()]: header }
		} as unknown as AuthedRequest);
	return { grants, sign };
}

describe('signing what people do', () => {
	it('takes the signature of their device', async () => {
		const { grants, sign } = world();
		await expect(sign(user, call)!(doing)).resolves.toEqual({ holder_kind: 'device' });
		expect(grants.accept.mock.calls[0][1]).toEqual(user);
		expect(grants.signFor).not.toHaveBeenCalled();
	});

	it('refuses a wrong one, and never lets the site sign instead', async () => {
		const { grants, sign } = world();
		grants.accept.mockRejectedValue(new Error('wrong'));
		await expect(sign(user, call)!(doing)).rejects.toThrow('wrong');
		await expect(sign(user, 'nothing')!(doing)).rejects.toThrow();
		await expect(sign(user, '')!(doing)).rejects.toThrow();
		await expect(sign({ did: user.did }, call)!(doing)).rejects.toThrow();
		expect(grants.signFor).not.toHaveBeenCalled();
	});

	it('lets the site sign without one, and goes on if that fails', async () => {
		const { grants, sign } = world();
		await expect(sign(user)!(doing)).resolves.toEqual({ holder_kind: 'site' });
		grants.signFor.mockRejectedValue(new Error('no key'));
		await expect(sign(user)!(doing)).resolves.toBeNull();
	});

	it('leaves bots alone', () => {
		const { sign } = world();
		expect(sign({ ...user, bot: true }, call)).toBeUndefined();
		expect(sign(undefined)).toBeUndefined();
	});

	it('takes what was checked already for a bot, also when it acts for someone', async () => {
		const { grants } = world();
		const signing = new SigningService(grants as never);
		const accepted = { holder_kind: 'bot' } as never;
		const request = { user: { did: user.did }, headers: { 'syr-action': call } } as never;
		signing.keep(request, accepted);
		await expect(signing.for(request)!(doing)).resolves.toBe(accepted);
		expect(grants.accept).not.toHaveBeenCalled();
		expect(grants.signFor).not.toHaveBeenCalled();
	});

	it('marks what was done through a bot', () => {
		const signed = { action_id: 'sha256-a', did: user.did };
		expect(markOf(null)).toEqual({});
		expect(markOf(signed as never)).toEqual({ action_id: 'sha256-a' });
		// As itself it is the author.
		expect(markOf({ ...signed, bot_did: user.did } as never)).toEqual({ action_id: 'sha256-a' });
		expect(markOf({ ...signed, bot_did: 'did:syr:zQmBot' } as never)).toEqual({
			action_id: 'sha256-a',
			via_bot: 'did:syr:zQmBot'
		});
	});
});
