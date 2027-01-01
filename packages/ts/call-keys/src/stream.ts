/**
 * What a streamer and their viewers tell each other: which pictures, sound and
 * subtitles there are, and the subtitles themselves. LiveKit passes it on and
 * can't read it. See `specs/streams` in the docs.
 */

import { open, seal } from './sealing';
import type { MediaKey } from './call-keys';
import { KEYRING } from './exchange';

/** Tracks called something like this belong to a stream: wait for its manifest. */
export const STREAM_TRACK = 'stream-';

export const STREAM_TOPICS = {
	/** From the streamer: a manifest, or the end. */
	manifest: 'slyng.stream',
	/** From the streamer: the subtitles to show now. */
	text: 'slyng.stream.text',
	/** From a viewer: send me the manifest. Has nothing in it. */
	ask: 'slyng.stream.ask',
	/** From a viewer: the subtitles they want, or none. */
	want: 'slyng.stream.want'
} as const;

export const STREAM_LIMITS = { video: 8, audio: 16, subtitles: 32, label: 100, text: 500 };
const MAX_BYTES = 15_000;

export const AUDIO_KINDS = ['main', 'dub', 'commentary', 'description'] as const;
export const SUBTITLE_KINDS = ['subtitles', 'captions', 'forced'] as const;

export interface StreamPicture {
	/** The name of the LiveKit track. */
	track: string;
	/** The format with its parameters, as in WebRTC. */
	mime: string;
	width: number;
	height: number;
	fps: number;
	/** Bits per second. */
	bitrate: number;
}

export interface StreamSound {
	track: string;
	/** Such as `en` or `pt-BR`, or `und` if unknown. */
	language: string;
	label: string;
	kind: (typeof AUDIO_KINDS)[number];
}

export interface StreamSubtitles {
	id: string;
	language: string;
	label: string;
	kind: (typeof SUBTITLE_KINDS)[number];
}

export interface StreamManifest {
	type: 'slyng.stream-manifest/0.1';
	/** New for each stream. */
	stream: string;
	/** Goes up with each change. */
	seq: number;
	video: StreamPicture[];
	/** The first one is for whoever hasn't chosen. */
	audio: StreamSound[];
	subtitles: StreamSubtitles[];
	/** It happens now, so viewers may go back in it by themselves. */
	live?: boolean;
	/**
	 * For live streams, how many minutes a viewer may go back at most. 0 is not
	 * at all. Left out, it is up to them.
	 */
	rewind?: number;
}

export interface StreamEnd {
	type: 'slyng.stream-end/0.1';
	stream: string;
}

export interface StreamText {
	type: 'slyng.stream-text/0.1';
	stream: string;
	/** Goes up with each message. */
	seq: number;
	subtitles: string;
	/** Plain text to show until the next message. Empty for nothing. */
	text: string;
}

export interface StreamWant {
	type: 'slyng.stream-want/0.1';
	stream: string;
	subtitles: string | null;
}

/** Seals messages with a key made from the media keys, and opens those of others. */
export class StreamBox {
	private readonly keys = new Map<string, Promise<CryptoKey>[]>();
	private ownIndex = 0;

	constructor(
		private readonly call: string,
		private readonly did: string
	) {}

	setKey(did: string, { epoch, bytes }: MediaKey): void {
		const ring = this.keys.get(did) ?? [];
		const index = epoch % KEYRING;
		ring[index] = streamKey(bytes);
		this.keys.set(did, ring);
		if (did === this.did) this.ownIndex = index;
	}

	private context(topic: string, sender: string): string {
		return `${topic}\n${this.call}\n${sender}`;
	}

	async seal(topic: string, message: object): Promise<Uint8Array<ArrayBuffer>> {
		const index = this.ownIndex;
		const key = await this.keys.get(this.did)?.[index];
		if (!key) throw new Error('No key to seal with');
		const plain = new Uint8Array(new TextEncoder().encode(JSON.stringify(message)));
		const sealed = await seal(key, this.context(topic, this.did), plain);
		if (sealed.length >= MAX_BYTES) throw new RangeError('The message is too long');
		const out = new Uint8Array(1 + sealed.length);
		out[0] = index;
		out.set(sealed, 1);
		return out;
	}

	/** Null unless `from` sealed it in this call, for this topic. */
	async open(from: string, topic: string, message: Uint8Array): Promise<unknown> {
		if (message.length > MAX_BYTES) return null;
		try {
			const key = await this.keys.get(from)?.[message[0]];
			if (!key) return null;
			const plain = await open(key, this.context(topic, from), message.subarray(1));
			return JSON.parse(new TextDecoder().decode(plain));
		} catch {
			return null;
		}
	}
}

async function streamKey(bytes: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
	const material = await crypto.subtle.importKey('raw', bytes, 'HKDF', false, ['deriveKey']);
	const info = new TextEncoder().encode('slyng stream v1');
	return crypto.subtle.deriveKey(
		{ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info },
		material,
		{ name: 'AES-GCM', length: 256 },
		false,
		['encrypt', 'decrypt']
	);
}

type Raw = Record<string, unknown>;
const isRaw = (value: unknown): value is Raw => typeof value === 'object' && value !== null;
const isId = (value: unknown): value is string =>
	typeof value === 'string' && value.length > 0 && value.length <= 64;
const isCount = (value: unknown): value is number =>
	typeof value === 'number' && Number.isFinite(value) && value > 0;
const isSeq = (value: unknown): value is number => Number.isSafeInteger(value);
const isStream = (value: unknown): value is string => isId(value) && value.length >= 16;

/** Labels are someone else's text, so keep them to one short line. */
const label = (value: unknown) =>
	typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, STREAM_LIMITS.label) : '';
const oneOf = <T extends string>(all: readonly T[], value: unknown): T =>
	all.find((one) => one === value) ?? all[0];

function list(value: unknown, limit: number): Raw[] | null {
	return Array.isArray(value) && value.length <= limit && value.every(isRaw) ? value : null;
}

/** Someone else's message, checked. Null if it breaks a rule. */
export function readManifest(raw: unknown): StreamManifest | StreamEnd | null {
	if (!isRaw(raw) || !isStream(raw.stream)) return null;
	const { stream } = raw;
	if (raw.type === 'slyng.stream-end/0.1') return { type: raw.type, stream };
	if (raw.type !== 'slyng.stream-manifest/0.1' || !isSeq(raw.seq)) return null;
	const video = list(raw.video, STREAM_LIMITS.video);
	const audio = list(raw.audio, STREAM_LIMITS.audio);
	const subtitles = list(raw.subtitles, STREAM_LIMITS.subtitles);
	if (!video || !audio || !subtitles) return null;
	const tracks = [...video, ...audio].map(({ track }) => track);
	if (!tracks.every((track) => isId(track) && track.startsWith(STREAM_TRACK))) return null;
	const ids = subtitles.map(({ id }) => id);
	if (!ids.every(isId)) return null;
	if (new Set(tracks).size < tracks.length || new Set(ids).size < ids.length) return null;
	for (const { mime, width, height, fps, bitrate } of video) {
		if (typeof mime !== 'string' || mime.length > 200) return null;
		if (![width, height, fps, bitrate].every(isCount)) return null;
	}
	const about = ({ language, label: name }: Raw) => ({
		language: isId(language) ? language : 'und',
		label: label(name)
	});
	// Anything odd is a no, as it isn't a yes.
	const rewind = typeof raw.rewind === 'number' && raw.rewind > 0 ? raw.rewind : 0;
	return {
		type: raw.type,
		stream,
		seq: raw.seq,
		...(raw.live === true && { live: true }),
		...(raw.rewind !== undefined && { rewind }),
		video: video.map(({ track, mime, width, height, fps, bitrate }) => ({
			track: track as string,
			mime: mime as string,
			width: width as number,
			height: height as number,
			fps: fps as number,
			bitrate: bitrate as number
		})),
		audio: audio.map((a) => ({
			track: a.track as string,
			...about(a),
			kind: oneOf(AUDIO_KINDS, a.kind)
		})),
		subtitles: subtitles.map((s) => ({
			id: s.id as string,
			...about(s),
			kind: oneOf(SUBTITLE_KINDS, s.kind)
		}))
	};
}

export function readStreamText(raw: unknown): StreamText | null {
	if (!isRaw(raw) || raw.type !== 'slyng.stream-text/0.1' || !isStream(raw.stream)) return null;
	const { type, stream, seq, subtitles, text } = raw;
	if (!isSeq(seq) || !isId(subtitles) || typeof text !== 'string') return null;
	return { type, stream, seq, subtitles, text: text.slice(0, STREAM_LIMITS.text) };
}

export function readStreamWant(raw: unknown): StreamWant | null {
	if (!isRaw(raw) || raw.type !== 'slyng.stream-want/0.1' || !isStream(raw.stream)) return null;
	const { type, stream, subtitles } = raw;
	return subtitles === null || isId(subtitles) ? { type, stream, subtitles } : null;
}
