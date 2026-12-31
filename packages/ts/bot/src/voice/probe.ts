/** Says what is in a file or at an address, before playing it. */

import { basename, dirname, join } from 'node:path';
import type { AUDIO_KINDS, SUBTITLE_KINDS } from '@slyng/call-keys';
import { PICKY, runOnce } from './ffmpeg';
import { openInput, type SourceOptions } from './input';
import { PlayerError } from './player-error';

export interface VideoInfo {
	/** Which one it is in the file. */
	index: number;
	codec: string;
	width: number;
	height: number;
	/** 0 if the file doesn't say. */
	fps: number;
}

export interface AudioInfo {
	index: number;
	codec: string;
	channels: number;
	/** Such as `en`, or `und` if the file doesn't say. */
	language: string;
	/** What the file calls it, often nothing. */
	label: string;
	kind: (typeof AUDIO_KINDS)[number];
}

export interface SubtitleInfo {
	index: number;
	codec: string;
	language: string;
	label: string;
	kind: (typeof SUBTITLE_KINDS)[number];
	/** False for pictures of text, as on discs, which can't be sent. */
	text: boolean;
}

export interface MediaInfo {
	/** In milliseconds. Null for live streams. */
	duration: number | null;
	video: VideoInfo[];
	audio: AudioInfo[];
	subtitles: SubtitleInfo[];
}

interface RawStream {
	index: number;
	codec_type?: string;
	codec_name?: string;
	width?: number;
	height?: number;
	avg_frame_rate?: string;
	channels?: number;
	disposition?: Record<string, number>;
	tags?: Record<string, string>;
}

const PICTURES = ['dvd_subtitle', 'dvb_subtitle', 'hdmv_pgs_subtitle', 'xsub', 'dvb_teletext'];

/** Codes from discs that languages have a second one for, which browsers know. */
const OTHER_CODES: Record<string, string> = {
	...{ alb: 'sq', arm: 'hy', baq: 'eu', bur: 'my', chi: 'zh', cze: 'cs', dut: 'nl' },
	...{ fre: 'fr', geo: 'ka', ger: 'de', gre: 'el', ice: 'is', mac: 'mk', mao: 'mi' },
	...{ may: 'ms', per: 'fa', rum: 'ro', slo: 'sk', tib: 'bo', wel: 'cy' }
};

export function languageTag(code = 'und'): string {
	const lower = code.toLowerCase();
	try {
		return Intl.getCanonicalLocales(OTHER_CODES[lower] ?? lower.replace(/_/g, '-'))[0] ?? 'und';
	} catch {
		return 'und';
	}
}

function rate(fraction = '0/0'): number {
	const [top, bottom] = fraction.split('/').map(Number);
	return bottom ? Math.round((top / bottom) * 100) / 100 : 0;
}

export function readProbe(json: string): MediaInfo {
	const { streams = [], format = {} } = JSON.parse(json) as {
		streams?: RawStream[];
		format?: { duration?: string };
	};
	const of = (type: string) => streams.filter((s) => s.codec_type === type);
	const about = ({ index, codec_name = 'unknown', tags = {} }: RawStream) => ({
		index,
		codec: codec_name,
		language: languageTag(tags.language),
		label: tags.title ?? ''
	});
	return {
		duration: format.duration ? Math.round(Number(format.duration) * 1000) : null,
		video: of('video')
			.filter((s) => !s.disposition?.attached_pic)
			.map(({ index, codec_name = 'unknown', width = 0, height = 0, avg_frame_rate }) => {
				return { index, codec: codec_name, width, height, fps: rate(avg_frame_rate) };
			}),
		audio: of('audio').map((s) => {
			const { comment, visual_impaired, dub } = s.disposition ?? {};
			const kind = comment ? 'commentary' : visual_impaired ? 'description' : dub ? 'dub' : 'main';
			return { ...about(s), channels: s.channels ?? 0, kind };
		}),
		subtitles: of('subtitle').map((s) => {
			const { forced, hearing_impaired } = s.disposition ?? {};
			const kind = forced ? 'forced' : hearing_impaired ? 'captions' : 'subtitles';
			return { ...about(s), kind, text: !PICTURES.includes(s.codec_name ?? '') };
		})
	};
}

/** ffprobe comes with ffmpeg, and lies next to it. */
const ffprobeFor = (ffmpeg = 'ffmpeg') =>
	join(dirname(ffmpeg), basename(ffmpeg).replace('ffmpeg', 'ffprobe'));

/** The same rules apply as for playing it. Rejects with a `PlayerError`. */
export async function probe(
	source: string | URL,
	options: SourceOptions = {}
): Promise<MediaInfo> {
	const { args, env } = await openInput(source, options);
	const show = ['-of', 'json', '-show_streams', '-show_format'];
	const look = (tolerant: boolean) =>
		runOnce(
			ffprobeFor(options.ffmpeg),
			['-hide_banner', '-loglevel', 'level+error', ...show, ...args(0, tolerant)],
			{ env }
		);
	let found = await look(false);
	if (found.problem && PICKY.test(found.problem)) found = await look(true);
	if (found.problem) {
		throw new PlayerError('source_failed', `This can't be opened: ${found.problem}`);
	}
	return readProbe(found.out);
}
