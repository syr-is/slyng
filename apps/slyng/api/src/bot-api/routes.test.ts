import { status } from '@grpc/grpc-js';
import { loadSync } from '@grpc/proto-loader';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { MissingPermission } from '../auth/missing-permission';
import { CallError, fromHttp } from './errors';
import { BotClient } from './proto';
import { ROUTES, type Api } from './routes';
import type { Fields } from './wire';

const DID = 'did:syr:abc123';

/** A request with a valid id in every field that takes one. */
const FULL: Fields = {
	server_id: 'server:s1',
	channel_id: 'channel:c1',
	thread_id: 'channel:thread_t1',
	message_id: 'message:m1',
	category_id: 'channel_category:k1',
	role_id: 'server_role:r1',
	override_id: 'permission_override:o1',
	upload_id: 'upload:u1',
	interaction_id: 'interaction:i1',
	user_id: DID,
	code: 'Ab12Cd34',
	id: `sha256-${'a'.repeat(43)}`,
	proof: '{}',
	request: '{}',
	name: 'x'
};

function recorder(replies: Record<string, unknown> = {}) {
	const calls: { call: string; body: unknown }[] = [];
	const api: Api = {
		did: DID,
		send: async (call, body) => {
			calls.push({ call, body });
			return replies[call] ?? {};
		},
		attempt: async (call) => {
			calls.push({ call, body: undefined });
			return { status: 200, data: { data: {} } };
		}
	};
	return { api, calls };
}

describe('the rpc table', () => {
	const rpcs = Object.entries(BotClient.service).filter(([, m]) => !m.requestStream);

	it('has a route for every rpc in bot.proto, and no others', () => {
		const proto = loadSync(join(__dirname, '../../../../../packages/proto/bot.proto'));
		const wanted = Object.keys(proto['slyng.bot.v1.Bot']).filter((name) => name !== 'Connect');
		expect(Object.keys(ROUTES).sort()).toEqual(wanted.sort());
		expect(rpcs.map(([name]) => name).sort()).toEqual(wanted.sort());
	});

	it.each(rpcs)('%s builds an address and a reply that fits the proto', async (name, method) => {
		const { api, calls } = recorder({
			'GET /servers/server%3As1/channels': [{ id: 'channel:c1', my_permissions: '7' }]
		});
		const reply = await ROUTES[name](FULL, api);
		expect(calls.length).toBeGreaterThan(0);
		for (const { call } of calls) {
			expect(call).toMatch(/^(GET|POST|PUT|PATCH|DELETE) (\/[\w.%@-]+)+(\?[\w=&%.+-]*)?$/);
		}
		expect(() => method.responseSerialize(reply)).not.toThrow();
	});

	const EVIL = [
		'..',
		'../..',
		'@me',
		'a/b',
		'server:../x',
		'server:a/b',
		'server:a?b',
		'server:a#b',
		'server:%2e%2e',
		'server:',
		'server:a\r\nx: y',
		'channel:c1/messages',
		'',
		'did:syr:../x'
	];
	const FIELDS = [
		'server_id',
		'channel_id',
		'thread_id',
		'category_id',
		'role_id',
		'override_id',
		'upload_id',
		'interaction_id',
		'message_id',
		'user_id',
		'code'
	];
	it.each(rpcs)('%s sends no odd id anywhere it is not an ordinary value', async (name) => {
		const plain = recorder({ 'GET /servers/server%3As1/channels': [] });
		await ROUTES[name](FULL, plain.api).catch(() => {});
		const shape = plain.calls.map(({ call }) => call.split('?')[0].split('/').length);

		for (const field of FIELDS) {
			for (const evil of EVIL) {
				// Asking about the whole server is fine.
				if (name === 'GetMyPermissions' && field === 'channel_id' && !evil) continue;
				const { api, calls } = recorder();
				await ROUTES[name]({ ...FULL, [field]: evil }, api).catch((err) =>
					expect(err).toMatchObject({ code: expect.any(Number) })
				);
				calls.forEach(({ call }, i) => {
					const path = call.split('?')[0];
					expect(path.split('/')).toHaveLength(shape[i]);
					expect(path).not.toMatch(/\.\.|%2e|%2f|%3f|[\r\n#]/i);
					if (!['LeaveServer', 'GetMyPermissions', 'ListServers'].includes(name)) {
						expect(path).not.toMatch(/servers\/.*@me/);
					}
				});
			}
		}
	});

	it('refuses an id of another kind', async () => {
		const { api, calls } = recorder();
		await expect(ROUTES.DeleteChannel({ channel_id: 'server:s1' }, api)).rejects.toMatchObject({
			code: status.INVALID_ARGUMENT,
			details: 'channel_id is not valid'
		});
		await expect(ROUTES.GetServer({}, api)).rejects.toMatchObject({
			details: 'server_id is missing'
		});
		expect(calls).toEqual([]);
	});

	it('narrows a search, and says where its next page starts', async () => {
		const search = vi.fn(async (_call: string) => ({ items: [], total: 1, next: '5_message:a' }));
		const reply = await ROUTES.SearchMessages(
			{
				server_id: 'server:s1',
				query: 'a, b',
				sender_ids: ['did:syr:a', 'did:syr:b'],
				channel_ids: [],
				has: ['image'],
				order: 'oldest'
			},
			{ did: 'did:syr:bot', send: search, attempt: vi.fn() }
		);
		const params = new URL(search.mock.calls[0][0].slice(4), 'http://x').searchParams;
		expect(Object.fromEntries(params)).toEqual({
			q: 'a, b',
			limit: '50',
			offset: '0',
			sender_id: 'did:syr:a,did:syr:b',
			has: 'image',
			order: 'oldest'
		});
		expect(reply.next).toBe('5_message:a');
	});

	it('passes a change along with only the parts it has', async () => {
		const { api, calls } = recorder();
		const edit = (body: Fields) => ROUTES.EditMessage({ ...FULL, ...body }, api);
		await edit({ content: 'hi', embeds: [], components: [] });
		await edit({ embeds: [], components: [], clear_components: true });
		expect(calls.map((c) => JSON.parse(JSON.stringify(c.body)))).toEqual([
			{ content: 'hi' },
			{ components: [] }
		]);
	});

	it('turns the answer to an interaction into its HTTP form', async () => {
		const { api, calls } = recorder();
		await ROUTES.RespondToInteraction(
			{
				interaction_id: 'interaction:i1',
				response: 'choices',
				choices: { items: [{ name: 'One', value: { number: 0 } }] }
			},
			api
		);
		await ROUTES.EditInteractionMessage({ interaction_id: 'interaction:i1', body: {} }, api);
		expect(calls[0].body).toEqual({ type: 'choices', choices: [{ name: 'One', value: 0 }] });
		expect(calls[1].call).toBe('PATCH /interactions/interaction%3Ai1/messages/%40original');
	});
});

describe('refusals', () => {
	it.each([
		[400, status.INVALID_ARGUMENT],
		[401, status.UNAUTHENTICATED],
		[403, status.PERMISSION_DENIED],
		[404, status.NOT_FOUND],
		[409, status.ALREADY_EXISTS],
		[500, status.INTERNAL],
		[503, status.UNAVAILABLE]
	])('%i becomes %i, in the same words', (http, code) => {
		expect(fromHttp({ status: http, data: { message: 'No such thing' } })).toMatchObject({
			code,
			details: 'No such thing'
		});
	});

	it('says how long to wait, and what was wrong', () => {
		const slow = fromHttp({ status: 429, data: { message: 'Slow mode', retry_after: 2.5 } });
		expect(slow).toBeInstanceOf(CallError);
		expect(slow.code).toBe(status.RESOURCE_EXHAUSTED);
		expect(slow.metadata.get('retry-after-ms')).toEqual(['2500']);
		const invalid = fromHttp({
			status: 400,
			data: { message: 'Validation failed', errors: [{ path: ['name'], message: 'Too long' }] }
		});
		expect(invalid.details).toBe('Validation failed: name: Too long');
	});
});

describe('a refusal over permissions', () => {
	it('names the permission for programs too', () => {
		const body = new MissingPermission('BAN_MEMBERS').getResponse();
		const { code, details, metadata } = fromHttp({ status: 403, data: body } as never);
		expect({ code, details, missing: metadata.get('missing-permission') }).toEqual({
			code: status.PERMISSION_DENIED,
			details: 'BAN_MEMBERS required',
			missing: ['BAN_MEMBERS']
		});
	});
});
