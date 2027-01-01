import { describe, expect, it } from 'vitest';
import { createMediaKey } from './call-keys';
import {
	readManifest,
	readStreamText,
	readStreamControl,
	readStreamState,
	readStreamWant,
	StreamBox,
	type StreamManifest
} from './stream';

const TOPIC = 'slyng.stream';
const picture = {
	track: 'stream-v1',
	mime: 'video/VP8',
	width: 1280,
	height: 720,
	fps: 30,
	bitrate: 2_500_000
};
const manifest = {
	type: 'slyng.stream-manifest/0.1',
	stream: 'c3RyZWFtLTAwMDAwMDAx',
	seq: 1,
	video: [picture],
	audio: [{ track: 'stream-a1', language: 'en', label: 'English', kind: 'main' }],
	subtitles: [{ id: 's1', language: 'es', label: 'Español', kind: 'captions' }]
};

describe('StreamBox', () => {
	const pair = () => {
		const maren = new StreamBox('call', 'did:maren');
		const teo = new StreamBox('call', 'did:teo');
		const key = createMediaKey(17);
		maren.setKey('did:maren', key);
		teo.setKey('did:maren', key);
		return { maren, teo, key };
	};

	it('opens what the sender sealed, also with a key from before', async () => {
		const { maren, teo } = pair();
		const first = await maren.seal(TOPIC, manifest);
		expect(first[0]).toBe(1);
		const next = createMediaKey(18);
		maren.setKey('did:maren', next);
		teo.setKey('did:maren', next);
		expect(await teo.open('did:maren', TOPIC, first)).toEqual(manifest);
		expect(await teo.open('did:maren', TOPIC, await maren.seal(TOPIC, { a: 1 }))).toEqual({ a: 1 });
	});

	it('refuses other topics, calls, senders and changed messages', async () => {
		const { maren, teo, key } = pair();
		const sealed = await maren.seal(TOPIC, manifest);
		expect(await teo.open('did:maren', 'slyng.stream.text', sealed)).toBeNull();
		teo.setKey('did:nadia', key);
		expect(await teo.open('did:nadia', TOPIC, sealed)).toBeNull();
		const elsewhere = new StreamBox('other call', 'did:teo');
		elsewhere.setKey('did:maren', key);
		expect(await elsewhere.open('did:maren', TOPIC, sealed)).toBeNull();
		sealed[20] ^= 1;
		expect(await teo.open('did:maren', TOPIC, sealed)).toBeNull();
		expect(await teo.open('did:maren', TOPIC, new Uint8Array())).toBeNull();
	});

	it("doesn't seal more than a message can carry", async () => {
		const { maren } = pair();
		await expect(maren.seal(TOPIC, { text: 'x'.repeat(15_000) })).rejects.toThrow(RangeError);
	});
});

describe('messages', () => {
	it('reads a manifest, and leaves out what it does not know', () => {
		expect(readManifest({ ...manifest, more: 1 })).toEqual(manifest);
		const end = { type: 'slyng.stream-end/0.1', stream: manifest.stream };
		expect(readManifest(end)).toEqual(end);
	});

	it('cuts labels and mends what is only for show', () => {
		const [sound] = manifest.audio;
		const read = readManifest({
			...manifest,
			audio: [{ ...sound, language: 5, kind: 'opera', label: `a\n\u2028 b${'x'.repeat(200)}` }]
		});
		expect(read).toMatchObject({
			audio: [{ language: 'und', kind: 'main', label: expect.stringMatching(/^a bx{97}$/) }]
		});
	});

	it.each([
		['no object', null],
		['another type', { ...manifest, type: 'slyng.stream-manifest/9' }],
		['a short name', { ...manifest, stream: 'short' }],
		['too many pictures', { ...manifest, video: Array(9).fill(picture) }],
		['the same track twice', { ...manifest, video: [picture, picture] }],
		['a track that is not of a stream', { ...manifest, video: [{ ...picture, track: 'camera' }] }],
		['a size that makes no sense', { ...manifest, video: [{ ...picture, width: -1 }] }],
		['a number too big', { ...manifest, video: [{ ...picture, fps: Infinity }] }]
	])('refuses %s', (_, raw) => expect(readManifest(raw)).toBeNull());

	it('says whether it is live, and how far viewers may go back', () => {
		const read = (more: object) => {
			const { live, rewind } = readManifest({ ...manifest, ...more }) as StreamManifest;
			return [live, rewind];
		};
		expect(read({ live: true })).toEqual([true, undefined]);
		expect(read({ live: true, rewind: 5 })).toEqual([true, 5]);
		expect(read({ live: true, rewind: 0 })).toEqual([true, 0]);
		// Only a clear yes is one.
		expect(read({ live: 'yes' })).toEqual([undefined, undefined]);
		for (const rewind of [-1, '5', null, NaN]) expect(read({ live: true, rewind })[1]).toBe(0);
	});

	it('reads subtitles and wishes', () => {
		const { stream } = manifest;
		const text = { type: 'slyng.stream-text/0.1', stream, seq: 1, subtitles: 's1', text: 'Hi' };
		expect(readStreamText({ ...text, text: 'y'.repeat(600) })?.text).toHaveLength(500);
		expect(readStreamText({ ...text, text: 5 })).toBeNull();
		const want = { type: 'slyng.stream-want/0.1', stream, subtitles: null };
		expect(readStreamWant(want)).toEqual(want);
		expect(readStreamWant({ ...want, subtitles: 5 })).toBeNull();
	});

	it('takes the controls it knows, each once', () => {
		const read = (controls: unknown) =>
			(readManifest({ ...manifest, controls }) as StreamManifest).controls;
		expect(read(['seek', 'pause', 'dance', 'seek'])).toEqual(['pause', 'seek']);
		for (const odd of [undefined, 'pause', [], [5], ['dance']]) expect(read(odd)).toBeUndefined();
	});

	it('reads where it is, and what someone pressed', () => {
		const { stream } = manifest;
		const head = { type: 'slyng.stream-state/0.1', stream, seq: 3 };
		const state = { ...head, state: 'playing', position: 0, duration: 9000 };
		expect(readStreamState({ ...state, more: 1 })).toEqual(state);
		expect(readStreamState({ ...state, duration: -1 })?.duration).toBeNull();
		for (const odd of [{ state: 'idle' }, { position: -1 }, { position: NaN }, { seq: 0.5 }]) {
			expect(readStreamState({ ...state, ...odd })).toBeNull();
		}

		const control = { type: 'slyng.stream-control/0.1', stream, action: 'seek', position: 50 };
		expect(readStreamControl(control)).toEqual(control);
		const pause = { type: control.type, stream, action: 'pause' };
		expect(readStreamControl({ ...pause, position: 5 })).toEqual(pause);
		for (const odd of [{ position: '5' }, { position: Infinity }, { action: 'stop' }]) {
			expect(readStreamControl({ ...control, ...odd })).toBeNull();
		}
	});
});
