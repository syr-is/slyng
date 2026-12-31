import { status } from '@grpc/grpc-js';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EmbedBuilder, type FileInput } from '../src/index';
import type { FakeServer } from './fake-server';
import {
	ANN,
	channel,
	cleanUp,
	connected,
	ME,
	message,
	next,
	Refusal,
	TOKEN,
	until
} from './fake-server';

afterEach(cleanUp);

const echo = (fake: FakeServer) =>
	(fake.on.SendMessage = ({ channelId, body }) => message({ ...body, channelId, senderId: ME }));

async function received() {
	const { fake, client } = await connected();
	echo(fake);
	const arrived = next(client, 'messageCreate');
	fake.send({ messageCreate: message({ id: 'message:1', content: 'hi' }) });
	const [m] = await arrived;
	return { fake, client, m, at: { channelId: m.channelId, messageId: m.id } };
}

describe('a message', () => {
	it('can be answered, edited and deleted', async () => {
		const { fake, m, at } = await received();
		const reply = await m.reply('hello');
		expect(fake.asked('SendMessage')[0]).toMatchObject({
			channelId: 'channel:general',
			body: { content: 'hello', replyTo: ['message:1'] }
		});
		expect(reply.author.id).toBe(ME);

		fake.on.EditMessage = (r) => message({ id: r.messageId, senderId: ME, content: r.content });
		await reply.edit({ content: 'bye', components: [] });
		expect(reply.content).toBe('bye');
		expect(fake.asked('EditMessage')[0]).toMatchObject({
			messageId: reply.id,
			clearComponents: true,
			clearEmbeds: false
		});

		fake.on.DeleteMessage = () => ({});
		await m.delete();
		expect(fake.asked('DeleteMessage')).toEqual([at]);
	});
	it('can get reactions, a pin and a thread', async () => {
		const { fake, m, at } = await received();
		fake.on.AddReaction = fake.on.RemoveReaction = fake.on.PinMessage = () => ({});
		await m.react('👍');
		await m.react({ shortcode: 'party', url: 'https://slyng.test/party.png' });
		expect(fake.asked('AddReaction')).toMatchObject([
			{ ...at, value: '👍', kind: 'unicode' },
			{ value: 'party', kind: 'custom_emoji', imageUrl: 'https://slyng.test/party.png' }
		]);
		await m.pin();
		fake.on.CreateThread = (r) => ({ id: 'thread:1', parentId: r.channelId, name: r.name });
		const thread = await m.startThread('Plans');
		expect(m.thread).toBe(thread);
		await thread.send('first');
		expect(fake.asked('SendMessage')[0]!.channelId).toBe('thread:1');
	});
});

describe('a channel', () => {
	it('sends embeds and shows typing', async () => {
		const { fake, client } = await received();
		const general = client.channels.cache.get('channel:general')!;
		const sent = await general.send({
			embeds: [new EmbedBuilder().setTitle('Hi'), { title: 'Yo' }]
		});
		expect(sent.embeds.map((e) => e.title)).toEqual(['Hi', 'Yo']);
		general.setTyping();
		await until(() => fake.frames.length);
		expect(fake.frames[0]!.typing).toEqual({ channelId: 'channel:general' });
	});
	it('purges only what the filter picks', async () => {
		const { fake, client } = await received();
		fake.on.ListMessages = ({ limit }) => ({
			items: ['spam', 'fine', 'spam'].slice(0, limit).map((content) => message({ content }))
		});
		fake.on.DeleteMessage = () => ({});
		const general = client.channels.cache.get('channel:general')!;
		expect(await general.purge(10, (m) => m.content === 'spam')).toBe(2);
		expect(fake.asked('DeleteMessage')).toHaveLength(2);
	});
	it('passes on why a call can not be joined', async () => {
		const { client } = await received();
		const talk = client.channels.cache.get('channel:talk')!;
		const join = talk.isVoice() ? talk.join() : Promise.resolve();
		await expect(join).rejects.toMatchObject({ code: 'no_bot_api', call: 'GetVoiceToken' });
	});
});

describe('people', () => {
	it('can be written to, opening the conversation once', async () => {
		const { fake, client } = await received();
		await client.users.send(ANN, 'psst');
		expect(fake.asked('SendMessage')[0]!.channelId).toBe('channel:dm');
		fake.on.OpenDirectMessage = ({ userId }) =>
			channel('channel:bob', { type: 'direct', serverId: undefined, otherUserId: userId });
		await client.users.send('did:syr:bob', 'one');
		await client.users.send('did:syr:bob', 'two');
		expect(fake.asked('OpenDirectMessage')).toHaveLength(1);
	});
	it('can be moderated and given roles', async () => {
		const { fake, client } = await received();
		const row = { serverId: 'server:1', userId: ANN, roleIds: [] };
		fake.on.ListMembers = () => ({ items: [{ ...row, userId: `${ANN}a` }, row], total: 2 });
		const { members } = client.servers.cache.get('server:1')!;
		const ann = await members.fetch(ANN);
		expect(ann.id).toBe(ANN);
		await expect(members.fetch('did:syr:nobody')).rejects.toMatchObject({ code: 'not_found' });

		fake.on.TimeoutMember = fake.on.BanMember = fake.on.AddMemberRole = () => ({});
		await ann.timeout(90_000, 'calm down');
		expect(fake.asked('TimeoutMember')[0]).toMatchObject({ seconds: 90, reason: 'calm down' });
		await ann.ban({ deleteMessageSeconds: 60 });
		expect(fake.asked('BanMember')[0]).toMatchObject({ userId: ANN, deleteSeconds: 60 });
		await ann.roles.add('role:1');
		expect(fake.asked('AddMemberRole')[0]).toEqual({
			serverId: 'server:1',
			userId: ANN,
			roleId: 'role:1'
		});
	});
});

describe('files', () => {
	let folder: string;
	let storage: ReturnType<typeof createServer>;
	let stored: { headers: IncomingHttpHeaders; body: string }[];
	let answer: number;
	beforeEach(async () => {
		folder = await mkdtemp(join(tmpdir(), 'slyng-bot-'));
		stored = [];
		answer = 200;
		storage = createServer((request, response) => {
			let body = '';
			request.on('data', (chunk) => (body += chunk));
			request.on('end', () => {
				stored.push({ headers: request.headers, body });
				response.writeHead(answer).end();
			});
		});
		await new Promise<void>((done) => storage.listen(0, '127.0.0.1', done));
	});
	afterEach(async () => {
		storage.close();
		await rm(folder, { recursive: true });
	});

	async function send(file: FileInput) {
		const { fake, client } = await connected();
		echo(fake);
		const { port } = storage.address() as AddressInfo;
		fake.on.StartUpload = () => ({
			uploadId: 'upload:1',
			signedUrl: `http://127.0.0.1:${port}/up?signature=x`
		});
		let tries = 0;
		fake.on.FinishUpload = () => {
			// As when storage hasn't caught up yet.
			if (++tries === 1) throw new Refusal(status.ABORTED, 'Not there yet');
			return { url: 'https://slyng.test/f', filename: 'f' };
		};
		const sent = await client.channels.cache.get('channel:general')!.send({ files: [file] });
		return { sent, start: fake.asked('StartUpload')[0]! };
	}

	it('go up from a path, bytes or a stream', async () => {
		const path = join(folder, 'notes.txt');
		await writeFile(path, 'from a path');
		const { sent, start } = await send(path);
		expect(start).toEqual({
			filename: 'notes.txt',
			mimeType: 'text/plain',
			size: 11,
			channelId: 'channel:general'
		});
		expect(sent.attachments[0]!.url).toBe('https://slyng.test/f');

		await send({ data: Buffer.from('bytes'), name: 'a.png' });
		await send({ data: Readable.from(['a ', 'stream']), name: 'b.bin' });
		await send({ data: Readable.from([Buffer.from('sized')]), size: 5, type: 'audio/ogg' });
		expect(stored.map((s) => s.body)).toEqual(['from a path', 'bytes', 'a stream', 'sized']);
		expect(stored.map((s) => s.headers['content-type'])).toEqual([
			'text/plain',
			'image/png',
			'application/octet-stream',
			'audio/ogg'
		]);
		expect(stored.map((s) => s.headers['content-length'])).toEqual(['11', '5', '8', '5']);
		expect(JSON.stringify(stored)).not.toContain(TOKEN);
	}, 15_000);

	it('fail clearly', async () => {
		await expect(send(Buffer.alloc(0))).rejects.toMatchObject({ code: 'invalid' });
		answer = 403;
		await expect(send(Buffer.from('x'))).rejects.toThrow(/storage answered 403/);
	});
});
