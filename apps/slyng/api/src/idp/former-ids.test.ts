import { expect, it } from 'vitest';
import { useCurrentIds } from './former-ids';

const OLD = `did:syr:z6Mk${'a'.repeat(44)}`;
const OTHER = `did:syr:z6Mk${'b'.repeat(44)}`;
const NEW = `did:syr:zQm${'c'.repeat(44)}`;
const enc = encodeURIComponent;

function through(url: string, body?: unknown) {
	const req = { url, body } as never as { url: string; body: unknown };
	let called = 0;
	useCurrentIds({ current: (did) => (did === OLD ? NEW : did) })(
		req as never,
		{} as never,
		() => called++
	);
	expect(called).toBe(1);
	return req;
}

it('goes on with the new ID, wherever the older one is a whole value', () => {
	expect(through(`/api/x/${OLD}/y?did=${enc(OLD)}`).url).toBe(`/api/x/${enc(NEW)}/y?did=${enc(NEW)}`);
	expect(through(`/api/x/${enc(OTHER)}?q=${OTHER}`).url).toBe(`/api/x/${enc(OTHER)}?q=${OTHER}`);
	const { body } = through('/api/x', {
		user_id: OLD,
		people: [OLD, OTHER],
		deep: { did: OLD, none: null },
		content: OLD,
		text: `<@${OLD}>`
	});
	expect(body).toEqual({
		user_id: NEW,
		people: [NEW, OTHER],
		deep: { did: NEW, none: null },
		content: OLD,
		text: `<@${OLD}>`
	});
});

it.each([
	`/.well-known/syr/${enc(OLD)}`,
	`/api/identity/${enc(OLD)}/document`,
	`/api/identity/${enc(OLD)}/moved`,
	'/api/platform/delegations/verify',
	`/api/encryption/devices/${enc(OLD)}`,
	`/api/proxy?url=${enc(`https://files.example/${OLD}/cat.png`)}`
])('leaves what is about the older ID itself alone: %s', (url) => {
	const { url: after, body } = through(url, { did: OLD });
	expect(after).toBe(url);
	expect(body).toEqual({ did: OLD });
});
