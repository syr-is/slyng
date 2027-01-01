/**
 * Watches the streams in a call. Someone who streams offers versions of the
 * picture, sound tracks and subtitles. This asks for the list, takes one of
 * each, and nothing else gets sent to us. See `specs/streams` in the docs.
 */

import { type RemoteParticipant, type RemoteTrackPublication, type Room } from 'livekit-client';
import { SvelteMap } from 'svelte/reactivity';
import {
	readManifest,
	readStreamState,
	readStreamText,
	STREAM_TOPICS,
	STREAM_TRACK,
	type StreamBox,
	type StreamManifest,
	type StreamPicture,
	type StreamSound,
	type StreamState,
	type StreamSubtitles
} from '@slyng/call-keys';
import {
	canPlay,
	choosePicture,
	ConnectionLimit,
	formatOf,
	formats,
	qualities,
	type PictureChoice
} from './stream-choice';

import { StreamRemote } from './stream-remote.svelte';
import { startRewind, stopRewind, type Rewind, type RewindSource } from './rewind.svelte';

export type StreamFit = 'contain' | 'cover' | 'fill';

const POLL_MS = 250;
/** Data arrives, but there is still no picture: this app can't play it after all. */
const FAILED_MS = 5000;
/** Not shown anywhere for this long, so the picture can stop. */
const HIDDEN_MS = 5000;
const ASK_EVERY_MS = 1000;
const BAD_SHARE = 0.08;

export const isStreamTrack = (pub: { trackName: string }) => pub.trackName.startsWith(STREAM_TRACK);

/** What someone chose, for the rest of the call and whoever streams next. */
class Preferences {
	picture = $state<PictureChoice>({ quality: null, format: null });
	fit = $state<StreamFit>('contain');
	sound: StreamSound | null = null;
	subtitles: StreamSubtitles | null = null;
}
let preferences = $state.raw(new Preferences());

/** How shared pictures sit in their place, for the rest of the call. */
export const getFit = (): StreamFit => preferences.fit;
export function setFit(fit: StreamFit): void {
	preferences.fit = fit;
}

/** The one most like what they had: the same kind, or at least the same language. */
function alike<T extends StreamSound | StreamSubtitles>(all: T[], had: T | null): T | undefined {
	if (!had) return undefined;
	const same = all.filter(({ language }) => language === had.language);
	return (
		same.find((s) => s.label === had.label && s.kind === had.kind) ??
		same.find((s) => s.kind === had.kind) ??
		same[0]
	);
}

interface Link {
	room: Room;
	box: StreamBox;
	/** Put this on the screen as what someone shares, or take it away. */
	show(did: string, stream: MediaStream | null): void;
	/** Whether we have the key to decrypt this person. */
	hasKey(did: string): boolean;
}

/** One person's stream, as we see it. */
export class ViewedStream {
	manifest = $state.raw<StreamManifest | null>(null);
	/** What is on the screen. */
	picture = $state.raw<StreamPicture | null>(null);
	sound = $state<string | null>(null);
	subtitles = $state<string | null>(null);
	/** The subtitles to show now, as plain text. */
	text = $state('');
	/** Tracks this app can't play. */
	unplayable = $state.raw<ReadonlySet<string>>(new Set());
	/** For the buttons on the picture, if they offer any. */
	remote = $state.raw<StreamRemote | null>(null);
	/** It may be here before the manifest is. */
	private lastState: StreamState | null = null;

	private rough: ReadonlySet<string> = new Set();
	/** What we asked for, which may not be on the screen yet. */
	private target: StreamPicture | null = null;
	private targetSince = 0;
	private readonly limit = new ConnectionLimit();
	private readonly places = new Map<Element, number>();
	private hiddenSince = 0;
	private lastText = 0;
	private askedAt = 0;
	/** We said which subtitles we want, and got an answer. */
	private answered = true;
	private wantedAt = 0;
	private checkedAt = 0;
	private before = { lost: 0, received: 0, dropped: 0, decoded: 0 };
	private readonly timer: ReturnType<typeof setInterval>;
	private busy = false;

	constructor(
		private readonly link: Link,
		readonly participant: RemoteParticipant
	) {
		this.timer = setInterval(() => void this.poll(), POLL_MS);
	}

	get did(): string {
		return this.participant.identity;
	}
	get choice(): PictureChoice {
		return preferences.picture;
	}
	get qualities(): string[] {
		return qualities(this.manifest?.video ?? []);
	}
	/** Every format there is, and whether this app can play it. */
	get formats(): { name: string; playable: boolean }[] {
		const video = this.manifest?.video ?? [];
		return formats(video).map((name) => ({
			name,
			playable: video.some((v) => formatOf(v) === name && !this.unplayable.has(v.track))
		}));
	}
	/** There is a picture, but not one for this app. */
	get cannotPlay(): boolean {
		const { video = [] } = this.manifest ?? {};
		return video.length > 0 && video.every(({ track }) => this.unplayable.has(track));
	}

	setPicture(choice: Partial<PictureChoice>): void {
		const next = { ...preferences.picture, ...choice };
		const { video = [] } = this.manifest ?? {};
		const both = video.some(
			(v) => qualities([v])[0] === next.quality && formatOf(v) === next.format
		);
		// Not every size comes in every format. The last thing they said counts.
		if (next.quality && next.format && !both) {
			if (choice.quality) next.format = null;
			else next.quality = null;
		}
		preferences.picture = next;
		this.choose();
	}

	setSound(track: string): void {
		const sound = this.manifest?.audio.find((a) => a.track === track);
		if (!sound) return;
		preferences.sound = sound;
		this.sound = track;
		this.sync();
	}

	setSubtitles(id: string | null): void {
		preferences.subtitles = this.manifest?.subtitles.find((s) => s.id === id) ?? null;
		this.subtitles = id;
		this.text = '';
		this.rewind?.addText('');
		this.want();
	}

	/** Svelte action for wherever the picture goes, so it isn't bigger than needed. */
	place = (el: Element) => {
		const seen = new ResizeObserver(([{ contentRect }]) => {
			const { width, height } = contentRect;
			const shape = this.manifest?.video[0] ?? { width: 16, height: 9 };
			// Without the bars at the sides.
			const shown = Math.min(width, (height * shape.width) / shape.height);
			this.places.set(el, shown * devicePixelRatio);
			this.choose();
		});
		seen.observe(el);
		return {
			destroy: () => {
				seen.disconnect();
				this.places.delete(el);
				this.hiddenSince = Date.now();
			}
		};
	};

	async receive(topic: string, payload: Uint8Array): Promise<void> {
		const message = await this.link.box.open(this.did, topic, payload);
		if (topic === STREAM_TOPICS.text) {
			const text = readStreamText(message);
			if (!text || text.stream !== this.manifest?.stream || text.seq <= this.lastText) return;
			this.lastText = text.seq;
			if (text.subtitles !== this.subtitles) return;
			this.answered = true;
			this.text = text.text;
			this.rewind?.addText(text.text);
			return;
		}
		if (topic === STREAM_TOPICS.state) {
			const state = readStreamState(message);
			if (!state || this.ended.has(state.stream)) return;
			this.lastState = state;
			if (state.stream === this.manifest?.stream) this.remote?.hear(state);
			return;
		}
		const next = readManifest(message);
		if (!next) return;
		const { manifest } = this;
		if (next.type === 'slyng.stream-end/0.1') {
			this.ended.add(next.stream);
			if (manifest?.stream === next.stream) this.clear();
			return;
		}
		// The server could send an old one again.
		if (this.ended.has(next.stream)) return;
		if (manifest?.stream === next.stream && next.seq <= manifest.seq) return;
		await this.accept(next);
	}

	private readonly ended = new Set<string>();
	/** Only for live streams. */
	private rewind: Rewind | null = null;

	private rewindSources(): RewindSource[] {
		const { target, picture } = this;
		const pictures = target?.track === picture?.track ? [picture] : [picture, target];
		const sound = this.publication(this.sound)?.track;
		return [
			...pictures.flatMap((one): RewindSource[] => {
				const track = one && this.publication(one.track)?.track;
				if (!track) return [];
				const codec = formatOf(one).toLowerCase();
				return [{ track, kind: 'picture', codec, isOn: one === picture }];
			}),
			...(sound ? [{ track: sound, kind: 'sound' as const, codec: 'opus', isOn: true }] : [])
		];
	}

	private async accept(next: StreamManifest): Promise<void> {
		if (this.manifest && this.manifest.stream !== next.stream) {
			this.ended.add(this.manifest.stream);
			this.clear();
		}
		const codecs = RTCRtpReceiver.getCapabilities('video')?.codecs ?? [];
		this.unplayable = new Set(next.video.filter((v) => !canPlay(v, codecs)).map((v) => v.track));
		if (!next.live || next.rewind === 0 || !next.video.length) {
			if (this.rewind) stopRewind(this.did, this.rewind);
			this.rewind = null;
		} else if (!this.rewind || this.manifest?.rewind !== next.rewind) {
			this.rewind = startRewind(this.did, () => this.rewindSources(), next.rewind);
		}
		this.remote?.stop();
		this.remote = next.controls
			? new StreamRemote(next.controls, (action, position) =>
					this.tell('control', {
						type: 'slyng.stream-control/0.1',
						stream: next.stream,
						action,
						position
					})
				)
			: null;
		if (this.lastState?.stream === next.stream) this.remote?.hear(this.lastState);
		this.manifest = next;
		this.lastText = 0;
		this.sound = (alike(next.audio, preferences.sound) ?? next.audio[0])?.track ?? null;
		this.subtitles = alike(next.subtitles, preferences.subtitles)?.id ?? null;
		if (this.subtitles) this.want();
		await this.askBrowser(next);
		if (this.manifest === next) this.choose();
	}

	/** What the browser thinks it can play, and how well. It doesn't always know. */
	private async askBrowser({ video }: StreamManifest): Promise<void> {
		const answers = await Promise.all(
			video.map(async ({ track, mime, width, height, bitrate, fps }) => {
				const about = {
					contentType: mime,
					width,
					height,
					bitrate,
					framerate: fps
				};
				const info = await navigator.mediaCapabilities
					?.decodingInfo({ type: 'webrtc', video: about })
					.catch(() => null);
				return {
					track,
					supported: info?.supported ?? true,
					smooth: info?.smooth ?? true
				};
			})
		);
		const those = (test: (answer: (typeof answers)[number]) => boolean) =>
			answers.filter(test).map(({ track }) => track);
		this.unplayable = new Set([...this.unplayable, ...those((a) => !a.supported)]);
		this.rough = new Set(those((a) => !a.smooth));
	}

	private want(): void {
		const { manifest, subtitles } = this;
		if (!manifest) return;
		// They may not have our key yet, so say it again until they answer.
		this.answered = subtitles === null;
		this.wantedAt = Date.now();
		this.tell('want', {
			type: 'slyng.stream-want/0.1',
			stream: manifest.stream,
			subtitles
		});
	}

	private tell(what: 'want' | 'control', message: object): void {
		const topic = STREAM_TOPICS[what];
		void this.link.box
			.seal(topic, message)
			.then((sealed) => this.send(topic, sealed))
			.catch(() => {});
	}

	private send(topic: string, data: Uint8Array<ArrayBuffer>): Promise<void> {
		const destinationIdentities = [this.did];
		return this.link.room.localParticipant.publishData(data, {
			reliable: true,
			topic,
			destinationIdentities
		});
	}

	private publication(track: string | null | undefined): RemoteTrackPublication | undefined {
		return [...this.participant.trackPublications.values()].find((p) => p.trackName === track);
	}

	private get hidden(): boolean {
		return !this.places.size && this.hiddenSince > 0 && Date.now() - this.hiddenSince > HIDDEN_MS;
	}

	/** Decide on a picture again, after anything that matters for it changed. */
	private choose(): void {
		const { manifest } = this;
		if (!manifest) return;
		const next = this.hidden
			? null
			: choosePicture(manifest.video, preferences.picture, {
					unplayable: this.unplayable,
					rough: this.rough,
					width: this.places.size ? Math.max(...this.places.values()) : 0,
					limit: this.limit.value
				});
		if (next?.track !== this.target?.track) {
			this.target = next;
			this.targetSince = 0;
			this.before = { lost: 0, received: 0, dropped: 0, decoded: 0 };
		}
		if (!next && this.picture) {
			this.picture = null;
			this.link.show(this.did, null);
		}
		this.sync();
	}

	/** Take the tracks we decided on, and leave the others. */
	sync(): void {
		const wanted = [this.target?.track, this.picture?.track, this.sound];
		for (const pub of this.participant.trackPublications.values()) {
			if (!isStreamTrack(pub)) continue;
			const want = wanted.includes(pub.trackName);
			// Not decided before, so LiveKit's own answer doesn't help.
			if (this.taken.has(pub.trackSid) === want) continue;
			if (want) this.taken.add(pub.trackSid);
			else this.taken.delete(pub.trackSid);
			pub.setSubscribed(want);
		}
		this.rewind?.sync();
	}
	private readonly taken = new Set<string>();
	/** What is on screen. The same version comes back as another one after being deafened. */
	private shown: MediaStream | null = null;

	/** The picture we were waiting for can be shown, so take it instead of the other. */
	private change(stream: MediaStream): void {
		this.picture = this.target;
		this.shown = stream;
		this.link.show(this.did, stream);
		this.sync();
	}

	private async poll(): Promise<void> {
		this.remote?.tick();
		if (this.busy) return;
		this.busy = true;
		try {
			this.ask();
			if (!this.answered && Date.now() - this.wantedAt >= ASK_EVERY_MS) this.want();
			if (this.hidden !== !this.target) this.choose();
			await this.check();
		} finally {
			this.busy = false;
		}
	}

	/** Their tracks are here, but not the list that says what they are. */
	private ask(): void {
		const known = [...(this.manifest?.video ?? []), ...(this.manifest?.audio ?? [])];
		const names = new Set(known.map(({ track }) => track));
		const others = [...this.participant.trackPublications.values()].filter(isStreamTrack);
		if (others.every((pub) => names.has(pub.trackName))) return;
		if (Date.now() - this.askedAt < ASK_EVERY_MS) return;
		this.askedAt = Date.now();
		this.send(STREAM_TOPICS.ask, new Uint8Array([1])).catch(() => {});
	}

	private async check(): Promise<void> {
		const { target } = this;
		const track = this.publication(target?.track)?.track;
		if (!target || !track) return;
		const waiting = this.picture?.track !== target.track || this.shown !== track.mediaStream;
		const now = Date.now();
		if (!waiting && now - this.checkedAt < ASK_EVERY_MS) return;
		this.checkedAt = now;

		const next = { lost: 0, received: 0, dropped: 0, decoded: 0 };
		let frames = 0;
		(await track.getRTCStatsReport())?.forEach((s) => {
			if (s.type !== 'inbound-rtp') return;
			next.lost = Math.max(0, s.packetsLost ?? 0);
			next.received = s.packetsReceived ?? 0;
			next.dropped = s.framesDropped ?? 0;
			next.decoded = s.framesDecoded ?? 0;
			frames = s.framesReceived ?? 0;
		});
		if (this.target !== target) return;
		if (waiting) {
			if (next.decoded > 0) {
				this.before = next;
				this.change(track.mediaStream!);
			} else if (frames && this.link.hasKey(this.did)) {
				this.targetSince ||= now;
				if (now - this.targetSince < FAILED_MS) return;
				// For the rest of the call, whatever the browser says about it.
				this.unplayable = new Set([...this.unplayable, target.track]);
				this.choose();
			}
			return;
		}
		const { before } = this;
		this.before = next;
		const share = (bad: number, good: number) => bad > 0 && bad / (bad + good) > BAD_SHARE;
		const trouble =
			track.streamState === 'paused' ||
			share(next.lost - before.lost, next.received - before.received) ||
			// A page in the background may drop as many as it likes.
			(!document.hidden && share(next.dropped - before.dropped, next.decoded - before.decoded));
		const { video } = this.manifest!;
		if (this.limit.report(trouble, target.bitrate, video, now)) this.choose();
	}

	/** Their stream is over, but maybe another begins. */
	private clear(): void {
		const had = this.picture;
		if (this.rewind) stopRewind(this.did, this.rewind);
		this.rewind = null;
		this.remote?.stop();
		this.remote = null;
		this.manifest = null;
		this.target = this.picture = null;
		this.sound = this.subtitles = null;
		this.text = '';
		if (had) this.link.show(this.did, null);
		this.sync();
	}

	stop(): void {
		clearInterval(this.timer);
		this.clear();
	}
}

const streams = new SvelteMap<string, ViewedStream>();
let link: Link | null = null;

/** The stream of someone in our call. Only there once we know what is in it. */
export function getStream(did: string): ViewedStream | null {
	const stream = streams.get(did);
	return stream?.manifest ? stream : null;
}

export function watchStreams(next: Link): void {
	link = next;
	preferences = new Preferences();
}

/** Someone's tracks changed. */
export function syncStream(participant: RemoteParticipant): void {
	const has = [...participant.trackPublications.values()].some(isStreamTrack);
	const known = streams.get(participant.identity);
	if (has && known?.participant === participant) return known.sync();
	forgetStream(participant.identity);
	if (has && link) streams.set(participant.identity, new ViewedStream(link, participant));
}

export function receiveForStream(from: string, topic: string | undefined, data: Uint8Array): void {
	const { manifest, text, state } = STREAM_TOPICS;
	if (topic !== manifest && topic !== text && topic !== state) return;
	void streams.get(from)?.receive(topic, data);
}

export function forgetStream(did: string): void {
	streams.get(did)?.stop();
	streams.delete(did);
}

export function forgetStreams(): void {
	for (const did of [...streams.keys()]) forgetStream(did);
	link = null;
}
