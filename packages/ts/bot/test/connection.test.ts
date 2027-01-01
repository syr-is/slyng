import { status } from '@grpc/grpc-js';
import { inspect } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TIMING } from '../src/connection';
import { SlyngError } from '../src/index';
import { parseUrl } from '../src/rpc';
import {
	ANN,
	channel,
	cleanUp,
	connected,
	fakeServer,
	message,
	newClient,
	next,
	Refusal,
	TOKEN,
	until
} from './fake-server';

const usual = { ...TIMING };
beforeEach(() => void Object.assign(TIMING, { backoffMs: 20, maxBackoffMs: 50 }));
afterEach(() => {
	Object.assign(TIMING, usual);
	cleanUp();
});

describe('the address', () => {
	it('uses TLS on 443 for https', () => {
		expect(parseUrl('https://app.slyng.gg')).toEqual({ address: 'app.slyng.gg:443', secure: true });
		expect(parseUrl('https://slyng.test:8443/x').address).toBe('slyng.test:8443');
	});
	it('allows plain http only on this computer', () => {
		for (const url of ['http://localhost:5179', 'http://127.0.0.1:5179', 'http://[::1]:5179']) {
			expect(parseUrl(url).secure).toBe(false);
		}
		for (const url of [
			'http://slyng.test',
			'http://localhost.evil.test',
			'http://127.0.0.1.evil.test'
		]) {
			expect(() => parseUrl(url)).toThrow(expect.objectContaining({ code: 'insecure_url' }));
			expect(parseUrl(url, true).secure).toBe(false);
		}
	});
	it('explains a wrong one', () => {
		expect(() => parseUrl('app.slyng.gg')).toThrow(/should look like/);
		expect(() => parseUrl('ws://localhost')).toThrow(/https/);
	});
});

describe('the token', () => {
	it('fails clearly when it is wrong, without showing it', async () => {
		const client = newClient(await fakeServer());
		const error = await client.login('wrong-token').catch((e: unknown) => e);
		expect(error).toBeInstanceOf(SlyngError);
		expect(error).toMatchObject({ code: 'bad_token' });
		expect(inspect(error, { depth: 9, showHidden: true })).not.toContain('wrong-token');
	});
	it('starts only as what the program expects', async () => {
		const fake = await fakeServer();
		const wrong = { code: 'wrong_environment' };
		// From the token alone, without connecting.
		const live = newClient(fake, { expect: 'sandbox' });
		await expect(live.login('slyng_live_secret')).rejects.toMatchObject(wrong);
		const trial = newClient(fake, { expect: 'production' });
		await expect(trial.login('slyng_sandbox_secret')).rejects.toMatchObject(wrong);
		expect(fake.hellos).toHaveLength(0);

		// An old token doesn't say, so the server does.
		fake.onHello = (_, stream) =>
			fake.ready(stream, { environment: { kind: 'sandbox', sandboxName: 'Staging' } });
		const ready = vi.fn();
		const old = newClient(fake, { expect: 'production' });
		old.on('ready', ready);
		await expect(old.login(TOKEN)).rejects.toMatchObject(wrong);
		expect(ready).not.toHaveBeenCalled();

		const right = newClient(fake, { expect: 'sandbox' });
		await right.login(TOKEN);
		expect(right.environment).toEqual({ kind: 'sandbox', name: 'Staging' });
	});
	it('takes a server that says nothing of sandboxes for a live one', async () => {
		const { client } = await connected({ expect: 'production' });
		expect(client.environment).toEqual({ kind: 'production', name: null });
	});
	it('refuses an empty or broken one before connecting', async () => {
		const client = newClient(await fakeServer());
		await expect(client.login('')).rejects.toMatchObject({ code: 'bad_token' });
		const error = (await client.login('sec\nret').catch((e: unknown) => e)) as SlyngError;
		expect(error.code).toBe('bad_token');
		expect(error.message).not.toContain('sec');
	});
	it('is not in what the client prints, nor in what the server echoes', async () => {
		const { fake, client } = await connected();
		expect(inspect(client, { depth: 9, showHidden: true })).not.toContain(TOKEN);
		fake.on.GetUser = () => {
			throw new Refusal(status.INTERNAL, `Bad ${TOKEN}`);
		};
		await expect(client.users.fetch('did:syr:x')).rejects.toThrow('Bad [token]');
	});
	it('stops for good once it is revoked', async () => {
		const { fake, client } = await connected();
		const failed = next(client, 'error');
		fake.send({ disconnected: { reason: 'This token was revoked', reconnect: false } });
		const [error] = await failed;
		expect(error).toMatchObject({ code: 'bad_token', message: 'This token was revoked' });
		await new Promise((r) => setTimeout(r, 100));
		expect(fake.hellos).toHaveLength(1);
		expect(client.isReady()).toBe(false);
	});
});

describe('staying connected', () => {
	it('gives up a login when nobody answers', async () => {
		const fake = await fakeServer();
		fake.stop();
		await expect(newClient(fake).login(TOKEN)).rejects.toMatchObject({
			code: 'unavailable',
			message: expect.stringMatching(/^The server can't be reached: .*ECONNREFUSED [\d.:]+$/)
		});
	});

	it('resumes after a break and gets every event once', async () => {
		const { fake, client } = await connected();
		const seen: string[] = [];
		client.on('messageCreate', (m) => seen.push(m.content));
		fake.send({ messageCreate: message({ content: 'one' }) });
		await until(() => seen.length === 1);

		fake.onHello = (_, stream) => {
			stream.write({ sequence: 0, resumed: {} });
			stream.write({ sequence: 2, messageCreate: message({ content: 'one' }) });
			stream.write({ sequence: 3, messageCreate: message({ content: 'two' }) });
		};
		const resumed = next(client, 'resumed');
		fake.streams[0]!.end();
		expect(await resumed).toEqual([{ missed: false }]);
		await until(() => seen.length === 2);
		expect(seen).toEqual(['one', 'two']);
		expect(fake.hellos[1]).toMatchObject({ sessionId: 'session:1', lastSequence: 2 });
	});

	it('says afterwards which calls it joined and left during a break', async () => {
		const { fake, client } = await connected();
		client.setVoiceState({ channelId: 'channel:talk' });
		client.setVoiceState({ channelId: 'channel:stays' });
		await until(() => fake.frames.length === 2);
		fake.onHello = (_, stream) => void stream.write({ sequence: 0, resumed: {} });
		const [away, resumed] = [next(client, 'reconnecting'), next(client, 'resumed')];
		fake.streams[0]!.end();
		await away;
		client._leftCall('channel:talk');
		client.setVoiceState({ channelId: 'channel:other' });
		await resumed;
		await until(() => fake.frames.length === 4);
		expect(fake.frames.slice(2).map(({ voice }) => voice)).toMatchObject([
			{ channelId: 'channel:talk', inCall: false },
			{ channelId: 'channel:other', inCall: true }
		]);
	});

	it('starts over when the session is gone, and says so', async () => {
		const { fake, client } = await connected({ presence: { status: 'dnd' } });
		const ready = vi.fn();
		client.on('ready', ready);
		client.setVoiceState({ channelId: 'channel:talk' });
		await until(() => fake.frames.length === 2);
		fake.onHello = (_, stream) => fake.ready(stream, { channels: [channel('channel:new')] });

		const resumed = next(client, 'resumed');
		fake.send({ disconnected: { reason: 'Restarting', reconnect: true } });
		expect(await resumed).toEqual([{ missed: true }]);
		expect(ready).not.toHaveBeenCalled();
		expect([...client.channels.cache.keys()]).toEqual(['channel:new']);
		await until(() => fake.frames.length === 4);
		expect(fake.frames[2]!.presence?.status).toBe('dnd');
		expect(fake.frames[3]!.voice?.channelId).toBe('channel:talk');
	});

	it('comes back when the whole server restarts', async () => {
		const { fake, client } = await connected();
		fake.stop();
		await next(client, 'reconnecting');
		const again = await fakeServer(fake.port);
		await next(client, 'resumed');
		expect(again.hellos).toHaveLength(1);
		expect(client.isReady()).toBe(true);
	});

	it('sends heartbeats, and notices when nothing comes back', async () => {
		Object.assign(TIMING, { heartbeatMs: 20, silenceMs: 60 });
		const { fake, client } = await connected();
		await until(() => fake.frames.filter((f) => f.heartbeat).length > 5);
		expect(fake.hellos).toHaveLength(1);

		fake.streams[0]!.write = () => true;
		await next(client, 'reconnecting');
		await until(() => fake.hellos.length === 2);
	});

	it('waits as long as the server asks before connecting again', async () => {
		const { fake, client } = await connected();
		const [delays, usually] = [[] as number[], fake.onHello];
		client.on('reconnecting', ({ delayMs }) => delays.push(delayMs));
		fake.onHello = (_, stream) => {
			fake.onHello = usually;
			stream.emit('error', new Refusal(status.RESOURCE_EXHAUSTED, 'Slow down', 120).toStatus());
		};
		fake.streams[0]!.end();
		await next(client, 'resumed');
		expect(delays[1]).toBe(120);
	});

	it('ends quietly on destroy, and can log in again', async () => {
		const { fake, client } = await connected();
		const loud = vi.fn();
		client.on('error', loud).on('reconnecting', loud);
		client.destroy();
		await until(() => fake.streams.length === 0);
		expect(fake.goodbyes).toBe(1);
		await expect(client.users.fetch(ANN)).rejects.toMatchObject({ code: 'not_ready' });
		await client.login(TOKEN);
		expect(client.isReady()).toBe(true);
		expect(loud).not.toHaveBeenCalled();
	});
});

describe('calls', () => {
	it('waits out a rate limit and tries again', async () => {
		const { fake, client } = await connected();
		const times: number[] = [];
		fake.on.SendMessage = ({ body }) => {
			times.push(Date.now());
			if (times.length === 1) throw new Refusal(status.RESOURCE_EXHAUSTED, 'Slow down', 150);
			return message({ content: body!.content });
		};
		const sent = await client.channels.cache.get('channel:general')!.send('hello');
		expect(sent.content).toBe('hello');
		expect(times).toHaveLength(2);
		expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(145);
	});
	it('does not wait for a limit that has no end', async () => {
		const { fake, client } = await connected();
		fake.on.SendMessage = () => {
			throw new Refusal(status.RESOURCE_EXHAUSTED, 'That is too many');
		};
		const send = client.channels.cache.get('channel:general')!.send('x');
		await expect(send).rejects.toMatchObject({ code: 'rate_limited', call: 'SendMessage' });
		expect(fake.asked('SendMessage')).toHaveLength(1);
	});
	it('never repeats a message that may have arrived, but does repeat reads', async () => {
		const { fake, client } = await connected();
		const away = () => {
			throw new Refusal(status.UNAVAILABLE, 'Restarting');
		};
		fake.on.SendMessage = away;
		const general = client.channels.cache.get('channel:general')!;
		await expect(general.send('x')).rejects.toMatchObject({ code: 'unavailable' });
		expect(fake.asked('SendMessage')).toHaveLength(1);

		fake.on.GetMessage = () => {
			fake.on.GetMessage = () => message({ content: 'found' });
			return away();
		};
		expect((await general.messages.fetch('message:x')).content).toBe('found');
		expect(fake.asked('GetMessage')).toHaveLength(2);
	});
	it('stops waiting when the client is destroyed', async () => {
		const { fake, client } = await connected();
		fake.on.SendMessage = () => {
			throw new Refusal(status.RESOURCE_EXHAUSTED, 'Slow down', 60_000);
		};
		const send = client.channels.cache.get('channel:general')!.send('x');
		const failed = expect(send).rejects.toMatchObject({ code: 'destroyed' });
		await until(() => fake.asked('SendMessage').length === 1);
		await new Promise((r) => setTimeout(r, 20));
		client.destroy();
		await failed;
	});
	it('says what the server said', async () => {
		const { fake, client } = await connected();
		fake.on.DeleteMessage = () => {
			throw new Refusal(
				status.PERMISSION_DENIED,
				'You need MANAGE_MESSAGES',
				undefined,
				'MANAGE_MESSAGES'
			);
		};
		const error = await client.channels.cache
			.get('channel:general')!
			.messages.delete('message:1')
			.catch((e: unknown) => e);
		expect(error).toMatchObject({
			name: 'SlyngError',
			code: 'forbidden',
			message: 'You need MANAGE_MESSAGES',
			missing: 'MANAGE_MESSAGES'
		});
		expect((error as Error).stack).toContain('ChannelMessages.delete');
	});
});
