import { expect, test } from '@playwright/test';
import { GrpcBot, makeGrpcBot, status } from '../lib/bot';
import { API_URL } from '../lib/env';
import { makeServer, say, signUp, type Person } from '../lib/people';
import { sql } from '../lib/server';

/** What a person's app hears over the socket. */
async function listen(who: Person) {
	const heard: { op: number; d: any }[] = [];
	const ws = new WebSocket(`${API_URL.replace('http', 'ws')}/ws`);
	ws.onmessage = ({ data }) => heard.push(JSON.parse(String(data)));
	await new Promise((open) => (ws.onopen = open));
	ws.send(JSON.stringify({ event: 'message', data: { op: 1, d: { token: who.token } } }));
	await expect.poll(() => heard.some((e) => e.op === 10)).toBe(true);
	return {
		updates: (id: string) => heard.filter((e) => e.op === 74 && e.d.id === id).map((e) => e.d),
		text: () => JSON.stringify(heard),
		close: () => ws.close()
	};
}
const refusal = (work: Promise<unknown>) =>
	work.then(
		() => 'allowed',
		(err) => err.code
	);

test('a bot over gRPC sees what it may, and no more', async () => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const space = await makeServer(maren, [teo], [{ name: 'lounge' }, { name: 'office' }]);
	const { lounge, office } = space.channels;
	const bot = await makeGrpcBot(maren);
	const me = await bot.call('GetMe');
	expect(me).toMatchObject({ id: bot.did, display_name: 'Helper', bot: true });

	await bot.connect();
	const ready = await bot.next('ready');
	expect(ready.servers).toEqual([]);

	// Added while connected.
	await maren.ok('POST', `/servers/${space.id}/bots`, { did: bot.did });
	await bot.next('server_create', (s) => s.id === space.id);
	await bot.next('channel_create', (c) => c.id === lounge);
	await bot.next('channel_create', (c) => c.id === office);

	await say(teo, lounge, 'morning');
	const heard = await bot.next('message_create', (m) => m.content === 'morning');
	const sent = await bot.call('SendMessage', {
		channel_id: lounge,
		body: {
			content: 'hello',
			reply_to: [heard.id],
			embeds: [{ title: 'Today', description: 'Sunny', fields: [{ name: 'High', value: '21' }] }],
			components: [
				{ components: [{ type: 'button', custom_id: 'go', label: 'Go', style: 'primary' }] }
			]
		}
	});
	expect(sent).toMatchObject({ content: 'hello', sender_id: bot.did });
	expect(sent.embeds[0]).toMatchObject({ title: 'Today', fields: [{ name: 'High' }] });
	expect(sent.components[0].components[0]).toMatchObject({ custom_id: 'go', label: 'Go' });

	const history = await bot.call('ListMessages', { channel_id: lounge, after: heard.id });
	expect(history.items.map((m: any) => m.id)).toEqual([sent.id]);
	const stripped = await bot.call('EditMessage', {
		channel_id: lounge,
		message_id: sent.id,
		clear_components: true
	});
	expect(stripped).toMatchObject({ content: 'hello', components: [] });
	expect(stripped.embeds).toHaveLength(1);
	expect(stripped.edited_at).toBeUndefined();

	// People can't send any of that.
	for (const extra of [
		{ embeds: [{ title: 'Fake' }] },
		{ components: [{ components: [{ type: 'button', custom_id: 'a', label: 'A' }] }] }
	]) {
		const tried = await teo.call('POST', `/channels/${lounge}/messages`, {
			content: 'x',
			...extra
		});
		expect(tried.status).toBe(403);
	}
	const sly = await teo.ok('POST', `/channels/${lounge}/messages`, {
		content: 'x',
		interaction: { id: 'interaction:1', name: 'pay', user_id: maren.did }
	});
	expect(sly.interaction).toBeUndefined();

	// The office closes: nothing more from there, on the stream or by asking.
	await maren.ok('PUT', `/servers/${space.id}/overrides`, {
		scope_type: 'channel',
		scope_id: office,
		target_type: 'user',
		target_id: bot.did,
		allow: '0',
		deny: String((1n << 60n) - 1n)
	});
	await bot.next('channel_delete', (c) => c.id === office);
	await say(teo, office, 'secret');
	await say(teo, lounge, 'open');
	await bot.next('message_create', (m) => m.content === 'open');
	expect(JSON.stringify(bot.events)).not.toContain('secret');
	expect(await refusal(bot.call('ListMessages', { channel_id: office }))).toBe(
		status.PERMISSION_DENIED
	);
	expect(await refusal(bot.call('DeleteChannel', { channel_id: lounge }))).toBe(
		status.PERMISSION_DENIED
	);
	expect(await refusal(bot.call('GetServer', { server_id: '@me' }))).toBe(status.INVALID_ARGUMENT);

	// Every list reads as the proto has it.
	const at = { server_id: space.id };
	for (const [name, request] of Object.entries({
		ListServers: {},
		GetServer: at,
		ListChannels: at,
		ListCategories: at,
		ListMembers: at,
		ListRoles: at,
		ListEmojis: at,
		ListVoiceStates: at,
		ListDirectMessages: {},
		ListThreads: { channel_id: lounge },
		ListPins: { channel_id: lounge },
		SearchMessages: { ...at, query: 'open' },
		GetUser: { user_id: teo.did }
	})) {
		expect(await bot.call(name, request), name).toBeTruthy();
	}
	expect((await bot.call('ListMembers', at)).items).toHaveLength(3);
	expect((await bot.call('GetUser', { user_id: teo.did })).display_name).toBe('Teo');
	const { permissions } = await bot.call('GetMyPermissions', { ...at, channel_id: lounge });
	expect(BigInt(permissions)).toBeGreaterThan(0n);

	// Gone for a moment, and nothing missed.
	const last = bot.events.filter((e) => e.sequence).at(-1).sequence;
	bot.stream.cancel();
	await say(teo, lounge, 'while you were out');
	await bot.connect({ session_id: ready.session_id, last_sequence: last });
	await bot.next('resumed');
	await bot.next('message_create', (m) => m.content === 'while you were out');
	expect(bot.of('ready')).toHaveLength(1);

	await maren.ok('DELETE', `/bots/${encodeURIComponent(bot.did)}`, maren.sure);
	expect(await bot.next('disconnected')).toMatchObject({ reconnect: false });
	expect(await refusal(bot.call('ListServers'))).toBe(status.UNAUTHENTICATED);
	bot.close();
});

test('commands, buttons, forms and private replies', async () => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const space = await makeServer(maren, [teo]);
	const { lounge } = space.channels;
	const bot = await makeGrpcBot(maren);
	const other = await makeGrpcBot(maren, 'Other');
	for (const { did } of [bot, other]) await maren.ok('POST', `/servers/${space.id}/bots`, { did });
	await Promise.all([bot.connect(), other.connect()]);
	await Promise.all([bot.next('ready'), other.next('ready')]);

	const roll = {
		name: 'roll',
		description: 'Roll a die',
		direct_messages: true,
		options: [
			{
				type: 'integer',
				name: 'sides',
				description: 'How many',
				required: true,
				min: 2,
				choices: [
					{ name: 'Six', value: { number: 6 } },
					{ name: 'Twenty', value: { number: 20 } }
				]
			}
		]
	};
	const set = await bot.call('SetCommands', { commands: [roll] });
	expect(set.items[0].options[0].choices[1]).toMatchObject({ value: { number: 20 } });
	const again = await bot.call('SetCommands', {
		commands: [roll, { name: 'ban', description: 'Ban', required_permissions: String(1n << 1n) }]
	});
	expect(again.items.map((c: any) => c.name)).toEqual(['ban', 'roll']);
	expect(again.items[1].id).toBe(set.items[0].id);
	await bot.call('SetCommands', {
		server_id: space.id,
		commands: [{ ...roll, description: 'Only here' }]
	});
	const theirs = await teo.ok('GET', `/channels/${lounge}/commands`);
	expect(theirs.map((c: any) => [c.name, c.description, c.bot_did])).toContainEqual([
		'roll',
		'Only here',
		bot.did
	]);
	expect(theirs.filter((c: any) => c.name === 'roll')).toHaveLength(1);

	const app = await listen(teo);
	const watcher = await listen(maren);
	const use = (body: object, channel = lounge) =>
		teo.call('POST', `/channels/${channel}/interactions`, body);
	const command_id = theirs.find((c: any) => c.name === 'roll').id;

	expect((await use({ type: 'command', command_id, options: [] })).status).toBe(400);
	const used = await use({ type: 'command', command_id, options: [{ name: 'sides', value: 20 }] });
	expect(used.status).toBe(201);
	const { id } = used.body;
	const asked = await bot.next('interaction_create', (i) => i.id === id);
	expect(asked).toMatchObject({
		user_id: teo.did,
		command_name: 'roll',
		options: [{ name: 'sides', value: { number: 20 } }]
	});
	expect(other.of('interaction_create')).toEqual([]);
	const answer = { interaction_id: id, message: { ephemeral: true, body: { content: 'x' } } };
	expect(await refusal(other.call('RespondToInteraction', answer))).toBe(status.NOT_FOUND);

	const button = { type: 'button', custom_id: 'more', label: 'More', style: 'primary' };
	const { message: whisper } = await bot.call('RespondToInteraction', {
		interaction_id: id,
		message: {
			ephemeral: true,
			body: { content: 'only for you', components: [{ components: [button] }] }
		}
	});
	expect(whisper.ephemeral).toBe(true);
	expect(await refusal(bot.call('RespondToInteraction', answer))).toBe(status.ALREADY_EXISTS);
	await expect.poll(() => app.updates(id).map((u) => u.status)).toEqual(['private', 'answered']);
	expect(watcher.text()).not.toContain('only for you');
	expect(JSON.stringify(await teo.ok('GET', `/channels/${lounge}/messages`))).not.toContain(
		'only for you'
	);

	// Its button opens a form, and the form becomes a public message.
	const click = await use({ type: 'component', message_id: whisper.id, custom_id: 'more' });
	expect(click.status, JSON.stringify(click.body)).toBe(201);
	await bot.next('interaction_create', (i) => i.id === click.body.id && i.message);
	await bot.call('RespondToInteraction', {
		interaction_id: click.body.id,
		form: {
			custom_id: 'why',
			title: 'Why',
			fields: [{ custom_id: 'reason', label: 'Reason', style: 'short', required: true }]
		}
	});
	await expect.poll(() => app.updates(click.body.id).map((u) => u.status)).toEqual(['form']);
	const sent = await use({
		type: 'form',
		interaction_id: click.body.id,
		fields: { reason: 'luck' }
	});
	const filled = await bot.next('interaction_create', (i) => i.id === sent.body.id);
	expect(filled.fields).toEqual({ reason: 'luck' });
	await bot.call('RespondToInteraction', { interaction_id: sent.body.id, defer: {} });
	await bot.call('EditInteractionMessage', {
		interaction_id: sent.body.id,
		message_id: '@original',
		body: { content: 'Because: luck' }
	});
	const [newest] = await teo.ok('GET', `/channels/${lounge}/messages?limit=1`);
	expect(newest).toMatchObject({
		content: 'Because: luck',
		interaction: { id: sent.body.id, user_id: teo.did }
	});

	// In a direct message only what works there.
	await sql(`UPDATE user SET allow_dms = 'open' WHERE did = '${bot.did}'`);
	const { id: dm } = await teo.ok('POST', '/users/@me/channels', { recipient_id: bot.did });
	await bot.next('channel_create', (c) => c.id === dm);
	const inDm = await teo.ok('GET', `/channels/${dm}/commands`);
	expect(inDm.map((c: any) => c.name)).toEqual(['roll']);
	const direct = await use(
		{ type: 'command', command_id: inDm[0].id, options: [{ name: 'sides', value: 6 }] },
		dm
	);
	expect(direct.status, JSON.stringify(direct.body)).toBe(201);
	// Left alone, it fails.
	await expect
		.poll(() => app.updates(direct.body.id).map((u) => u.status), { timeout: 8_000 })
		.toEqual(['failed']);

	bot.close();
	await expect
		.poll(
			async () =>
				(await use({ type: 'command', command_id, options: [{ name: 'sides', value: 6 }] })).status
		)
		.toBe(503);
	other.close();
	app.close();
	watcher.close();
});
