/** Picks the version of a stream's picture that suits this app, its size and the connection. */

import type { StreamPicture } from '@slyng/call-keys';

export interface PictureChoice {
	/** Like `1080p, 30 fps`, or null for whatever suits best. */
	quality: string | null;
	/** Like `VP9`, or null for any. */
	format: string | null;
}

export interface Circumstances {
	/** Tracks this app can't play, or that turned out not to work. */
	unplayable: ReadonlySet<string>;
	/** Tracks the browser says it can't play smoothly. */
	rough: ReadonlySet<string>;
	/** How many pixels wide it is shown. */
	width: number;
	/** The most bits per second the connection carries, as far as we know. */
	limit: number;
}

/** A picture may be this much smaller than its place before a bigger one is worth it. */
const SMALLER_IS_FINE = 0.9;

export const formatOf = ({ mime }: StreamPicture) => mime.split(';')[0].replace(/^video\//i, '');
export const qualityOf = ({ height, fps }: StreamPicture) => `${height}p, ${Math.round(fps)} fps`;

/** Best first, each only once. */
export function qualities(video: StreamPicture[]): string[] {
	const sorted = [...video].sort((a, b) => b.height - a.height || b.fps - a.fps);
	return [...new Set(sorted.map(qualityOf))];
}

export const formats = (video: StreamPicture[]) => [...new Set(video.map(formatOf))];

function parameters(line: string): Map<string, string> {
	const pairs = line.split(';').map((part) => part.trim().toLowerCase().split('='));
	return new Map(pairs.map(([name, value = '']) => [name, value]));
}

/** Whether a codec the browser lists is the one a track is in. */
export function canPlay(
	{ mime }: Pick<StreamPicture, 'mime'>,
	codecs: Pick<RTCRtpCodec, 'mimeType' | 'sdpFmtpLine'>[]
): boolean {
	const [type, ...rest] = mime.split(';');
	const wanted = parameters(rest.join(';'));
	return codecs.some(({ mimeType, sdpFmtpLine = '' }) => {
		if (mimeType.toLowerCase() !== type.toLowerCase()) return false;
		const has = parameters(sdpFmtpLine);
		const same = (name: string, fallback: string, length?: number) =>
			(has.get(name) ?? fallback).slice(0, length) ===
			(wanted.get(name) ?? fallback).slice(0, length);
		// The last two digits are the level, which only limits what we send.
		if (/h264$/i.test(type)) {
			return same('profile-level-id', '42e01f', 4) && same('packetization-mode', '0');
		}
		return same('profile-id', '0');
	});
}

/** The track to show, or null if the app can't play any of them. */
export function choosePicture(
	video: StreamPicture[],
	{ quality, format }: PictureChoice,
	{ unplayable, rough, width, limit }: Circumstances
): StreamPicture | null {
	const playable = video.filter(({ track }) => !unplayable.has(track));
	const chosen = playable.filter(
		(v) => (!quality || qualityOf(v) === quality) && (!format || formatOf(v) === format)
	);
	const all = chosen.length ? chosen : playable;
	const smooth = all.filter(({ track }) => !rough.has(track));
	const good = smooth.length ? smooth : all;
	if (!good.length) return null;
	const small = Math.min(...good.map((v) => v.bitrate));
	const carried = good.filter((v) => v.bitrate <= Math.max(limit, small));
	const enough = carried.filter((v) => v.width >= width * SMALLER_IS_FINE);
	const least = (a: StreamPicture, b: StreamPicture) => a.width - b.width || a.bitrate - b.bitrate;
	const most = (a: StreamPicture, b: StreamPicture) => b.width - a.width || a.bitrate - b.bitrate;
	return enough.length ? enough.sort(least)[0] : carried.sort(most)[0];
}

const CALM_MS = 10_000;
const MAX_CALM_MS = 160_000;
/** One bad second happens. Two in a row are trouble. */
const BAD_SECONDS = 2;

/** Goes down when the connection gets worse, and carefully up again. */
export class ConnectionLimit {
	/** In bits per second. */
	value = Infinity;
	private bad = 0;
	private since = 0;
	private calmFor = CALM_MS;

	/** Once a second, with what is on now. True if the limit changed. */
	report(trouble: boolean, current: number, video: StreamPicture[], now: number): boolean {
		const bitrates = [...new Set(video.map((v) => v.bitrate))].sort((a, b) => a - b);
		if (trouble) {
			this.since = now;
			if (++this.bad < BAD_SECONDS) return false;
			const lower = bitrates.filter((bitrate) => bitrate < current).at(-1);
			this.bad = 0;
			if (lower === undefined) return false;
			// It was too much not long ago, so wait longer before trying again.
			if (this.value !== Infinity) this.calmFor = Math.min(this.calmFor * 2, MAX_CALM_MS);
			this.value = lower;
			return true;
		}
		this.bad = 0;
		if (this.value === Infinity || now - this.since < this.calmFor) return false;
		this.since = now;
		const next = bitrates.find((bitrate) => bitrate > this.value);
		// Stays below infinity at the top, which is how we know that it was bad.
		if (next === undefined) return false;
		this.value = next;
		return true;
	}
}
