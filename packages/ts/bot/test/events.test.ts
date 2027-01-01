import { status } from '@grpc/grpc-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Client, ThreadChannel, VoiceChannel } from '../src/index';
import {
	ANN,
	channel,
	cleanUp,
	connected,
	ME,
	message,
	next,
	Refusal,
	server,
	until,
	user
} from './fake-server';

afterEach(cleanUp);
const BOB = 'did:syr:bob';

describe('ready', () => {
	it('fills the caches', async () => {
		const { fake, client } = await connected();
		expect(client.user).toMatchObject({ id: ME, bot: true, name: 'bot' });
		const home = client.servers.cache.get('server:1')!;
		expect(home.channels.cache.map((c) => c.name)).toEqual(['general', 'talk']);
		const talk = client.channels.cache.get('channel:talk')!;
		expect(talk).toBeInstanceOf(VoiceChannel);
		expect(talk.isVoice() && talk.server).toBe(home);
		expect(fake.calls).toEqual([]);
	});
});

describe('messages', () => {
	it('come with their author, server and channel', async () => {
		const { fake, client } = await connected();
		const arrived = next(client, 'messageCreate');
		fake.send({ messageCreate: message({ content: 'hello', mentions: [ME] }) });
		const [m] = await arrived;
		expect(m.author).toMatchObject({ id: ANN, username: 'ann', bot: false, partial: false });
		expect(m.server?.name).toBe('Home');
		expect(m.channel.name).toBe('general');
		expect(m.isMentioned(client.user!)).toBe(true);
		expect(m.channel.messages.cache.get(m.id)).toBe(m);
	});

	it('stay in order while an author is looked up', async () => {
		const { fake, client } = await connected();
		const seen: string[] = [];
		client.on('messageCreate', (m) => seen.push(`${m.author.username}: ${m.content}`));
		client.on('messageUpdate', (before, after) =>
			seen.push(`${before?.content} > ${after.content}`)
		);
		const first = message({ content: 'a' });
		fake.send({ messageCreate: first });
		fake.send({ messageUpdate: { ...first, content: 'b' } });
		fake.send({ messageCreate: message({ content: 'c', senderId: BOB }) });
		await until(() => seen.length === 3);
		expect(seen).toEqual(['ann: b', 'a > b', 'bob: c']);
		expect(fake.asked('GetUser').map((r) => r.userId)).toEqual([ANN, BOB]);
	});

	it('still arrive when the author cannot be found, and only ask once', async () => {
		const { fake, client } = await connected();
		fake.on.GetUser = () => {
			throw new Refusal(status.NOT_FOUND);
		};
		const seen = vi.fn();
		client.on('messageCreate', seen);
		fake.send({ messageCreate: message() });
		await until(() => seen.mock.calls.length === 1);
		fake.send({ messageCreate: message() });
		await until(() => seen.mock.calls.length === 2);
		expect(fake.asked('GetUser')).toHaveLength(1);
	});

	it('from a new direct conversation know that they are one', async () => {
		const { fake, client } = await connected();
		fake.on.ListDirectMessages = () => ({
			items: [channel('channel:bob', { type: 'direct', serverId: undefined, otherUserId: BOB })]
		});
		const arrived = next(client, 'messageCreate');
		fake.send({ messageCreate: message({ channelId: 'channel:bob', senderId: BOB }) });
		const [m] = await arrived;
		expect(m.channel.isDirect()).toBe(true);
		expect(m.channel.recipient?.username).toBe('bob');
		expect(m.server).toBeNull();
	});

	it('remember only the latest of a channel', async () => {
		const { fake, client } = await connected();
		fake.on.ListMessages = () => ({
			items: Array.from({ length: 250 }, (_, i) => message({ content: String(i) }))
		});
		const { messages } = client.channels.cache.get('channel:general')!;
		expect((await messages.fetch()).size).toBe(250);
		expect(messages.cache.size).toBe(200);
		expect(messages.cache.first()?.content).toBe('50');
	});

	it('keep up with reactions, pins, polls and deletion', async () => {
		const { fake, client } = await connected();
		const at = { channelId: 'channel:general', messageId: 'message:r' };
		const arrived = next(client, 'messageCreate');
		fake.send({ messageCreate: message({ id: 'message:r' }) });
		const [m] = await arrived;

		let reaction = next(client, 'messageReactionAdd');
		fake.send({ reactionAdd: { ...at, userId: ANN, value: '👍' } });
		const [change, by] = await reaction;
		expect([change.value, change.message, by.id]).toEqual(['👍', m, ANN]);
		reaction = next(client, 'messageReactionAdd');
		fake.send({ reactionAdd: { ...at, userId: ME, value: '👍' } });
		await reaction;
		expect(m.reactions).toMatchObject([{ value: '👍', count: 2, me: true }]);
		const removed = next(client, 'messageReactionRemove');
		fake.send({ reactionRemove: { ...at, userId: ANN, value: '👍' } });
		await removed;
		expect(m.reactions).toMatchObject([{ count: 1, me: true }]);

		const pin = next(client, 'messagePin');
		fake.send({ pinAdd: { ...at, pinnedBy: ANN } });
		expect((await pin)[0]).toMatchObject({ pinnedBy: ANN, message: { pinned: true } });
		const poll = next(client, 'pollUpdate');
		const pollResults = { voters: 1, counts: [{ option: 'a', count: 1 }] };
		fake.send({ pollUpdate: { ...at, pollResults } });
		expect((await poll)[0].results?.counts).toEqual([{ option: 'a', count: 1 }]);

		const deleted = next(client, 'messageDelete');
		fake.send({ messageDelete: at });
		expect((await deleted)[0]).toMatchObject({ id: 'message:r', message: { deleted: true } });
		expect(m.channel.messages.cache.has('message:r')).toBe(false);
	});

	it('before a change can still be used', async () => {
		const { fake, client } = await connected();
		fake.on.PinMessage = () => ({});
		const first = message();
		fake.send({ messageCreate: first });
		const updated = next(client, 'messageUpdate');
		fake.send({ messageUpdate: { ...first, content: 'b' } });
		await (await updated)[0]!.pin();
		expect(fake.asked('PinMessage')[0]!.messageId).toBe(first.id);
	});
});

describe('servers', () => {
	it('tells a join from a change, and a leave', async () => {
		const { fake, client } = await connected();
		const at = { serverId: 'server:1', userId: BOB };
		const joined = next(client, 'memberJoin');
		fake.send({ memberUpdate: { ...at, joinedAt: new Date().toISOString() } });
		const [bob] = await joined;
		const changed = next(client, 'memberUpdate');
		fake.send({ memberUpdate: { ...at, nickname: 'Bobby', roleIds: ['role:1'] } });
		const [before, after] = await changed;
		expect([before?.nickname, after.nickname]).toEqual([null, 'Bobby']);
		expect(after).toBe(bob);
		expect(after.roles.has('role:1')).toBe(true);
		const left = next(client, 'memberLeave');
		fake.send({ memberRemove: at });
		expect((await left)[0]).toBe(bob);

		const old = next(client, 'memberUpdate');
		fake.send({ memberUpdate: { ...at, userId: ANN, joinedAt: '2026-01-01T00:00:00Z' } });
		expect((await old)[0]).toBeNull();
	});

	it('announces a new one once its channels are there, and forgets a lost one', async () => {
		const { fake, client } = await connected();
		fake.on.ListChannels = ({ serverId }) => ({ items: [channel('channel:new', { serverId })] });
		const added = next(client, 'serverCreate');
		fake.send({ serverCreate: server('server:2') });
		const [fresh] = await added;
		expect(fresh.channels.cache.map((c) => c.id)).toEqual(['channel:new']);
		const gone = next(client, 'serverDelete');
		fake.send({ serverDelete: { serverId: 'server:2' } });
		expect((await gone)[0]).toBe(fresh);
		expect(client.channels.cache.has('channel:new')).toBe(false);
	});

	it('follows channels, categories, roles and threads', async () => {
		const { fake, client } = await connected();
		const on = { serverId: 'server:1' };
		const renamed = next(client, 'channelUpdate');
		fake.send({ channelUpdate: channel('channel:general', { name: 'lobby' }) });
		const [was, is] = await renamed;
		expect([was?.name, is.name]).toEqual(['general', 'lobby']);

		const role = { id: 'role:1', name: 'Mods', permissionsAllow: '4', ...on };
		const made = next(client, 'roleCreate');
		fake.send({ roleCreate: role });
		expect((await made)[0].allow.toArray()).toEqual(['MANAGE_MESSAGES']);
		const changed = next(client, 'roleUpdate');
		fake.send({ roleUpdate: { ...role, name: 'Crew' } });
		expect((await changed).map((r) => r?.name)).toEqual(['Mods', 'Crew']);

		const category = next(client, 'categoryCreate');
		fake.send({ categoryCreate: { id: 'category:1', name: 'Games', ...on } });
		expect((await category)[0].name).toBe('Games');

		const started = next(client, 'threadUpdate');
		const thread = { id: 'thread:1', parentId: 'channel:general', name: 'Plans', createdBy: ANN };
		fake.send({ threadUpdate: { thread: { ...thread, activeUntil: '2099-01-01T00:00:00Z' } } });
		const [none, plans] = await started;
		expect(none).toBeNull();
		expect(plans).toBeInstanceOf(ThreadChannel);
		expect([plans.parent, plans.server?.id, plans.archived]).toEqual([is, 'server:1', false]);

		const removed = next(client, 'channelDelete');
		fake.send({ channelDelete: { id: 'channel:general', ...on } });
		expect((await removed)[0]).toBe(is);
	});

	it('knows every call that a bot is in', async () => {
		const { fake, client } = await connected();
		const at = (channelId: string) => ({ userId: ANN, channelId, serverId: 'server:1' });
		const say = async (action: string, channelId?: string) => {
			const heard = next(client, 'voiceStateUpdate');
			fake.send({ voiceStateUpdate: { action, state: { ...at(channelId!), channelId } } });
			return heard;
		};
		const channels = () => client.voiceStatesOf(ANN).map((s) => s.channelId);
		const talk = client.channels.cache.get('channel:talk') as VoiceChannel;
		await say('join', talk.id);
		const [before] = await say('join', 'channel:other');
		expect(before).toBeNull();
		expect(channels()).toEqual([talk.id, 'channel:other']);
		expect(client.voiceStates.get(ANN)?.channelId).toBe('channel:other');
		expect(talk.voiceStates.size).toBe(1);
		const [was, now] = await say('leave', 'channel:other');
		expect([was?.channelId, now.channelId]).toEqual(['channel:other', null]);
		expect(client.voiceStates.get(ANN)?.channelId).toBe(talk.id);
		await say('join', 'channel:other');
		// A site from before 1.4 doesn't say which.
		await say('leave');
		expect(channels()).toEqual([]);
		expect(client.voiceStates.size).toBe(0);
	});

	it('follows presence, calls, typing and people', async () => {
		const { fake, client } = await connected();
		const presence = next(client, 'presenceUpdate');
		fake.send({ presenceUpdate: { userId: ANN, status: 'idle' } });
		await presence;
		expect((await client.users.fetch(ANN)).presence?.status).toBe('idle');

		const talk = client.channels.cache.get('channel:talk') as VoiceChannel;
		const state = { userId: ANN, channelId: talk.id, serverId: 'server:1' };
		const joined = next(client, 'voiceStateUpdate');
		fake.send({ voiceStateUpdate: { action: 'join', state } });
		expect((await joined)[1].channel).toBe(talk);
		expect(talk.voiceStates.map((s) => s.user.name)).toEqual(['ann']);
		const left = next(client, 'voiceStateUpdate');
		fake.send({ voiceStateUpdate: { action: 'leave', state } });
		const [before, after] = await left;
		expect([before?.channelId, after.channelId]).toEqual([talk.id, null]);
		expect(talk.voiceStates.size).toBe(0);

		const typing = next(client, 'typingStart');
		fake.send({ typingStart: { channelId: 'channel:general', userId: ANN } });
		expect((await typing)[0]).toMatchObject({ user: { id: ANN }, channel: { name: 'general' } });

		fake.on.GetUser = ({ userId }) => user(userId, { displayName: 'Ann Lee' });
		const changed = next(client, 'userUpdate');
		fake.send({ userUpdate: { userId: ANN } });
		expect((await changed).map((u) => u?.name)).toEqual(['ann', 'Ann Lee']);
	});

	it('goes on with the new ID of someone who moved', async () => {
		const { fake, client } = await connected();
		const NEW = 'did:syr:zQmNew';
		fake.on.GetUser = ({ userId }) => user(userId, { displayName: 'Ann' });
		await client.users.fetch(ANN);
		const changed = next(client, 'userIdChange');
		fake.send({ userIdChange: { from: ANN, to: NEW } });
		expect((await changed)[0]).toMatchObject({ from: ANN, user: { id: NEW, name: 'Ann' } });
		expect(client.users.cache.has(ANN)).toBe(false);
	});

	it('hands an error in an async listener to the error event', async () => {
		const { fake, client } = await connected();
		client.on('messageCreate', async () => {
			throw new Error('Oops');
		});
		const failed = next(client, 'error').catch((e: Error) => [e]);
		fake.send({ messageCreate: message() });
		expect((await failed)[0]).toMatchObject({ message: 'Oops' });
	});
});

it('explains that you have to log in first', () => {
	const client = new Client({ url: 'https://slyng.test' });
	expect(client.users.fetch(ANN)).rejects.toMatchObject({ code: 'not_ready' });
});
