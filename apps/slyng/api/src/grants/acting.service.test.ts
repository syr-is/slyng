import {
	callBody,
	callToHeader,
	makeAction,
	newSeed,
	seedSigner,
	type CallName
} from '@slyng/key-trees';
import { RecordId } from 'surrealdb';
import { lastValueFrom, of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { signedBy } from '../common/acting';
import { ActingService } from './acting.service';
import { GrantError } from './grant-error';
import { SigningService } from './signing.service';

/* eslint-disable @typescript-eslint/no-explicit-any */
const INES = 'did:syr:z6Mknes';
const BOT = 'did:syr:z6MkBot';
const GRANT = `sha256-${'g'.repeat(43)}`;
const address = { channelId: 'channel:a', messageId: 'message:1' };

function world() {
	const state = {
		server: 'server:a' as string | null,
		encrypted: false,
		message: {
			channel_id: new RecordId('channel', 'a'),
			sender_id: INES,
			via_bot: BOT as string | undefined,
			action_id: 'sha256-before'
		},
		role: { is_default: false },
		members: [] as any[]
	};
	const accept = vi.fn(async ({ action }: any, caller: any, doing: any) => ({
		action,
		action_id: 'sha256-now',
		did: action.did,
		bot_did: caller.bot_did,
		servers: null,
		doing
	}));
	const recordOnce = vi.fn(async () => undefined);
	let name: CallName | undefined;
	const gate = { answerWith: vi.fn() };
	const service = new ActingService(
		gate as any,
		{ get: (key: string) => (key === 'signable' ? name : undefined) } as any,
		{ accept, recordOnce } as any,
		new SigningService({} as any),
		{ resolveRouteServerId: async () => state.server } as any,
		{ findById: async () => ({ encrypted: state.encrypted }) } as any,
		{ findById: async () => state.message } as any,
		{ findMany: async () => state.members } as any,
		{ findById: async () => state.role } as any,
		{ findMany: async () => [{ did: BOT }] } as any
	);
	service.onModuleInit();
	const admit = gate.answerWith.mock.calls[0][0];
	const contextOf = (request: any) => ({
		getHandler: () => null,
		getType: () => 'http',
		switchToHttp: () => ({ getRequest: () => request })
	});
	const run = async (
		call: CallName | undefined,
		{ params = {}, query = {}, body = {} }: any,
		action = 'messages.send',
		did = INES
	) => {
		name = call;
		const signed = await makeAction(
			{ did, grant: GRANT, site: 'https://chat.example', action, target: {}, body: null },
			seedSigner(newSeed())
		);
		const context = contextOf({ params, query, body }) as any;
		const user = await admit(context, BOT, callToHeader(signed));
		return { user, context, doing: accept.mock.calls.at(-1)![2] };
	};
	return { state, service, run, accept, recordOnce };
}
const refused = (reason: string) => expect.objectContaining({ reason });

describe('what a bot does for someone', () => {
	it('is worked out from the request, and not from what was signed', async () => {
		const w = world();
		const { user, doing } = await w.run('SendMessage', {
			params: { channelId: 'channel:a' },
			body: { content: 'Hi' }
		});
		// No `bot`: whatever limits her limits the bot too.
		expect(user).toEqual({ id: INES, did: INES });
		expect(doing).toMatchObject({
			action: 'messages.send',
			target: { server: 'server:a', channel: 'channel:a' },
			body: callBody('SendMessage', { content: 'Hi' })
		});
		// Signed as something else, it is still checked as what it is.
		const pin = await w.run('PinMessage', { params: address });
		expect(pin.doing).toMatchObject({ action: 'messages.moderate', body: { kind: 'pin' } });
	});

	it('is refused if the request says more than is signed, or something else twice', async () => {
		const w = world();
		const params = { channelId: 'channel:a' };
		for (const request of [
			{ params, body: { content: 'Hi', encrypted: {} } },
			{ params, body: { content: 'Hi', channel_id: 'channel:b' } },
			{ params, body: { content: 'Hi' }, query: { content: 'No' } }
		]) {
			await expect(w.run('SendMessage', request)).rejects.toEqual(refused('unsigned_field'));
		}
		expect(w.accept).not.toHaveBeenCalled();
	});

	it('is only what is offered', async () => {
		const w = world();
		await expect(w.run(undefined, {})).rejects.toEqual(refused('not_offered'));
		const dashboard = { body: { name: 'x', type: 'dashboard' } };
		await expect(w.run('CreateChannel', dashboard)).rejects.toEqual(refused('not_offered'));
		w.state.server = null;
		await expect(w.run('AddReaction', { params: address })).rejects.toEqual(
			refused('only_in_servers')
		);
		w.state.encrypted = true;
		await expect(w.run('ListMessages', { params: address })).rejects.toBeInstanceOf(GrantError);
	});

	it('leaves alone what they wrote themselves, or another bot did', async () => {
		const w = world();
		const edit = { params: address, body: { content: 'Changed' } };
		expect((await w.run('EditMessage', edit)).doing.body).toMatchObject({ edits: 'sha256-before' });
		for (const via_bot of [undefined, 'did:syr:z6Mkther']) {
			w.state.message.via_bot = via_bot;
			for (const call of ['EditMessage', 'DeleteMessage'] as const) {
				const request = call === 'EditMessage' ? edit : { params: address };
				await expect(w.run(call, request)).rejects.toEqual(refused('not_sent_by_this_bot'));
			}
			// Not by calling it moderation either.
			await expect(
				w.run('DeleteMessage', { params: address }, 'messages.moderate')
			).rejects.toEqual(refused('not_sent_by_this_bot'));
		}
		w.state.message.sender_id = 'did:syr:z6MkTeo';
		const removed = await w.run('DeleteMessage', { params: address }, 'messages.moderate');
		expect(removed.doing.action).toBe('messages.moderate');
		// The message is somewhere else than the address says.
		w.state.message.channel_id = new RecordId('channel', 'b');
		await expect(w.run('DeleteMessage', { params: address })).rejects.toThrow('not found');
	});

	it('gives no bot more power that would stay', async () => {
		const w = world();
		const more = { params: { roleId: 'role:x' }, body: { permissions_allow: '1073741824' } };
		await expect(w.run('UpdateRole', more, 'servers.manage')).resolves.toBeDefined();
		w.state.members = [{ user_id: BOT, role_ids: [new RecordId('role', 'x')] }];
		await expect(w.run('UpdateRole', more, 'servers.manage')).rejects.toEqual(
			refused('role_of_a_bot')
		);
		w.state.members = [];
		w.state.role.is_default = true;
		await expect(w.run('UpdateRole', more, 'servers.manage')).rejects.toEqual(
			refused('role_of_a_bot')
		);
		const name = { params: { roleId: 'role:x' }, body: { name: 'Helpers' } };
		await expect(w.run('UpdateRole', name, 'servers.manage')).resolves.toBeDefined();
	});

	it('is marked as done through the bot, and recorded', async () => {
		const w = world();
		const reply = [{ id: 'message:1' }, { id: 'message:2', encrypted: {} }];
		const { context } = await w.run('ListMessages', { params: address }, 'messages.read');
		let seen: unknown;
		const next = { handle: () => of(((seen = signedBy()), reply)) };
		const got = await lastValueFrom(w.service.intercept(context, next as any));
		expect(seen).toEqual({ action_id: 'sha256-now', via_bot: BOT });
		expect(got).toEqual([reply[0]]);
		expect(w.recordOnce).toHaveBeenCalledOnce();
		expect(signedBy()).toEqual({});

		// As itself, it is the author.
		const own = await w.run('ListMessages', { params: address }, 'messages.read', BOT);
		expect(own.user).toEqual({ id: BOT, did: BOT, bot: true });
		await lastValueFrom(w.service.intercept(own.context, next as any));
		expect(seen).toEqual({ action_id: 'sha256-now' });
	});
});
