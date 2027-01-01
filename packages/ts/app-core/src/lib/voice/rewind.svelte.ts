/**
 * Going back in a live stream, each viewer for themselves. What arrives is kept
 * in memory for some minutes, encoded as it came, and played from there. The
 * live stream goes on underneath. Nothing is written to a disk, and it is gone
 * once the stream is over or you leave.
 */

import type { RemoteParticipant, RemoteTrack } from 'livekit-client';
import { SvelteMap } from 'svelte/reactivity';
import { getMediaSettings } from '../stores/media-settings.svelte';
import { RewindBuffer, type RewindCodec, type RewindKind } from './rewind-buffer';
import { playableAgain, RewindPlayer } from './rewind-player';
import type { FromTap, ToTap } from './rewind-tap';
import { getVoiceState } from './voice-state.svelte';

/** What someone's shared screen is called if others may go back in it. */
export const REWINDABLE_SHARE = 'screen_share_rewind';

const TICK_MS = 250;
/** So close to the present, one might as well be there. */
const LIVE_MS = 1500;
/** Not shown anywhere for this long, so it goes back to live. */
const HIDDEN_MS = 2000;
/** In bytes, for all streams together. Phones close apps that take more. */
const MEMORY = { computer: 250_000_000, phone: 80_000_000 };

const isPhone = () =>
	matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches;
const now = () => performance.timeOrigin + performance.now();

interface Link {
	/** To the worker that decrypts. */
	tap: MessagePort;
	/** Of what this person shares, from 0 to 1. */
	loudness(did: string): number;
	/** Keep quiet what they share now, or don't anymore. */
	silence(did: string, silent: boolean): void;
}

/** A track to keep. */
export interface RewindSource {
	track: RemoteTrack;
	kind: RewindKind;
	codec: string;
	/** Seen or heard, not only on its way. */
	isOn: boolean;
}

let link: Link | null = null;
let playable = $state.raw<ReadonlySet<string>>(new Set());
let lastRun = 0;
const byRun = new Map<number, Rewind>();
const rewinds = new SvelteMap<string, Rewind>();

const tell = (message: ToTap) => link?.tap.postMessage(message);

export class Rewind {
	/** How many seconds ago what is on now was live. 0 for live. */
	behind = $state(0);
	/** How many seconds one can go back. */
	available = $state(0);
	/** The subtitles that were on then. */
	text = $state('');

	private readonly buffer = new RewindBuffer();
	private readonly runs = new Map<RemoteTrack, { id: number; kind: RewindKind; wasOn: boolean }>();
	private player = $state.raw<RewindPlayer | null>(null);
	private seenAt = 0;
	private stopped = false;
	private readonly timer = setInterval(() => this.tick(), TICK_MS);

	constructor(
		private readonly did: string,
		/** What there is right now. */
		private readonly sources: () => RewindSource[],
		/** The most minutes that the streamer allows. */
		private readonly most = Infinity
	) {}

	/** Svelte action for a canvas. Only there while it isn't live. */
	get show() {
		return this.player?.show ?? null;
	}

	private get minutes(): number {
		// Whoever a moderator deafened doesn't hear the past either.
		if (getVoiceState().rights.deafened) return 0;
		return Math.min(getMediaSettings().rewindMinutes, this.most);
	}

	/** Goes this many seconds further back. */
	back(seconds: number): void {
		this.to(this.behind + seconds);
	}

	/** To what was live this many seconds ago. */
	to(behind: number): void {
		if (this.stopped) return;
		const from = this.buffer.from;
		const time = Math.max(now() - behind * 1000, now() - this.minutes * 60_000, from ?? 0);
		if (from === null || now() - time < LIVE_MS) return this.live();
		if (!this.player) {
			this.player = new RewindPlayer(this.buffer, () => link?.loudness(this.did) ?? 0);
			this.seenAt = now();
			link?.silence(this.did, true);
		}
		this.player.seek(time);
		this.update();
	}

	live(): void {
		if (!this.player) return;
		this.player.stop();
		this.player = null;
		this.behind = 0;
		link?.silence(this.did, false);
	}

	/** Subtitles that are shown from now on. */
	addText(text: string): void {
		if (!this.stopped) this.buffer.addText(now(), text);
	}

	receive({ run, ...item }: FromTap): void {
		if (this.stopped) return;
		this.buffer.push(run, item);
	}

	/** Keeps what there is now, and leaves what there was. */
	sync(): void {
		if (this.stopped) return;
		const sources = this.minutes ? this.sources() : [];
		// Without the picture, the sound alone isn't worth going back to.
		const isPlayable = sources.every(({ codec }) => playable.has(codec));
		const wanted = new Map(isPlayable ? sources.map((s) => [s.track, s]) : []);
		for (const [track, { id, wasOn }] of this.runs) {
			if (wanted.has(track)) continue;
			this.runs.delete(track);
			byRun.delete(id);
			tell({ track: track.mediaStreamID, run: null });
			if (wasOn) this.buffer.close(id);
			else this.buffer.discard(id);
		}
		for (const [track, { kind, codec, isOn }] of wanted) {
			let run = this.runs.get(track);
			if (!run) {
				run = { id: ++lastRun, kind, wasOn: false };
				this.runs.set(track, run);
				byRun.set(run.id, this);
				this.buffer.start(run.id, kind, codec as RewindCodec);
				tell({ track: track.mediaStreamID, run: run.id });
			}
			run.wasOn ||= isOn;
		}
		if (!this.minutes) {
			this.live();
			this.buffer.clear();
		}
	}

	/** For good: nothing is taken or kept from then on. */
	stop(): void {
		this.stopped = true;
		clearInterval(this.timer);
		this.live();
		for (const [track, { id }] of this.runs) {
			byRun.delete(id);
			tell({ track: track.mediaStreamID, run: null });
		}
		this.runs.clear();
		this.buffer.clear();
		this.available = 0;
	}

	private tick(): void {
		this.sync();
		for (const [track, { id }] of this.runs) {
			const [played] = track.receiver?.getSynchronizationSources() ?? [];
			if (played) this.buffer.align(id, played.rtpTimestamp, played.timestamp);
		}
		const bytes = (isPhone() ? MEMORY.phone : MEMORY.computer) / rewinds.size;
		this.buffer.trim(now(), { ms: this.minutes * 60_000, bytes });
		this.update();
	}

	private update(): void {
		const { from } = this.buffer;
		const most = this.minutes * 60;
		this.available = from === null ? 0 : Math.max(0, Math.min(most, (now() - from) / 1000));
		const { player } = this;
		if (!player) return;
		if (player.isShown) this.seenAt = now();
		if (from === null || now() - this.seenAt > HIDDEN_MS) return this.live();
		// The oldest went, and that is what was on.
		if (player.position < from) player.seek(from + LIVE_MS);
		player.tick();
		const behind = now() - player.position;
		if (behind < LIVE_MS) return this.live();
		this.behind = behind / 1000;
		this.text = this.buffer.textAt(player.position);
	}
}

/** Before a call, so nothing of it is missed. */
export function watchRewinds(next: Link): void {
	link = next;
	next.tap.onmessage = ({ data }: MessageEvent<FromTap>) => byRun.get(data.run)?.receive(data);
	void playableAgain().then((codecs) => (playable = codecs));
}

/** Null if there is no going back in what this person shares, or not in this app. */
export function getRewind(did: string): Rewind | null {
	return rewinds.get(did) ?? null;
}

export function startRewind(did: string, sources: () => RewindSource[], most?: number): Rewind {
	stopRewind(did);
	const rewind = new Rewind(did, sources, most);
	rewinds.set(did, rewind);
	return rewind;
}

/** With `only`, just that one, and not what took its place. */
export function stopRewind(did: string, only = rewinds.get(did)): void {
	only?.stop();
	if (rewinds.get(did) === only) rewinds.delete(did);
}

export function stopRewinds(): void {
	for (const did of [...rewinds.keys()]) stopRewind(did);
	shares.clear();
	link?.tap.close();
	link = null;
}

/** Someone's tracks changed, and a screen they share may be one to go back in. */
export function syncShare(participant: RemoteParticipant): void {
	const { identity } = participant;
	const shared = () =>
		[...participant.trackPublications.values()].filter((p) => p.trackName === REWINDABLE_SHARE);
	const known = rewinds.get(identity);
	if (!shared().length) {
		const share = shares.get(identity);
		shares.delete(identity);
		if (share) stopRewind(identity, share);
		return;
	}
	if (known) return known.sync();
	const rewind = startRewind(identity, () =>
		shared().flatMap(({ track, kind, mimeType }) =>
			track
				? {
						track,
						kind: kind === 'video' ? ('picture' as const) : ('sound' as const),
						codec: mimeType?.split('/')[1].toLowerCase() ?? '',
						isOn: true
					}
				: []
		)
	);
	shares.set(identity, rewind);
	rewind.sync();
}
/** Those of shared screens, by who shares. */
const shares = new Map<string, Rewind>();
