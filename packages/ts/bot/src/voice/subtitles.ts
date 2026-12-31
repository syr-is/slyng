/** Reads subtitles as ffmpeg writes them, and knows which are on. */

import type { Readable } from 'node:stream';
import { STREAM_LIMITS } from '@slyng/call-keys';
import { asText, QUIET, runOnce } from './ffmpeg';
import { openInput, type SourceOptions } from './input';
import { PlayerError } from './player-error';

export interface Cue {
	/** In milliseconds. */
	start: number;
	end: number;
	text: string;
}

const TIME = '(-?\\d+):(-?\\d+):(-?\\d+),(-?\\d+)';
const CUE = new RegExp(`^\\d+\\n${TIME} --> ${TIME}\\n([\\s\\S]*)$`);

/** One entry of an `.srt` file. ffmpeg gives each part of a time its own sign. */
export function parseCue(entry: string): Cue | null {
	const match = CUE.exec(entry.trim());
	if (!match) return null;
	const n = match.slice(1, 9).map(Number);
	const at = (i: number) => ((n[i] * 60 + n[i + 1]) * 60 + n[i + 2]) * 1000 + n[i + 3];
	const text = match[9].trim();
	return text ? { start: at(0), end: at(4), text } : null;
}

const parse = (entries: string[]) => entries.map(parseCue).filter((cue) => cue !== null);
/** Entries start with a number and a time, so an empty line in a text doesn't end it. */
const BETWEEN = /\n\n(?=\d+\n-?\d+:-?\d+:|$)/;

export async function* readCues(stream: Readable): AsyncGenerator<Cue> {
	let held = '';
	for await (const chunk of stream.setEncoding('utf8') as AsyncIterable<string>) {
		const entries = (held + chunk).split(BETWEEN);
		held = entries.pop()!;
		yield* parse(entries);
	}
	yield* parse([held]);
}

/** What to show at a moment, with the ones that started first on top. */
export function textAt(cues: Cue[], position: number): string {
	return cues
		.filter(({ start, end }) => start <= position && position < end)
		.map(({ text }) => text)
		.join('\n')
		.slice(0, STREAM_LIMITS.text);
}

/** All of a file that has nothing but subtitles, by the same rules as anything we play. */
export async function loadSubtitles(source: string | URL, options: SourceOptions): Promise<Cue[]> {
	const { args, env } = await openInput(source, options);
	const output = ['-map', '0:s:0', ...asText, 'pipe:1'];
	const { out, problem } = await runOnce(
		options.ffmpeg ?? 'ffmpeg',
		[...QUIET, ...args(0, false), ...output],
		{ env }
	);
	if (problem) {
		throw new PlayerError('source_failed', `These subtitles can't be read: ${problem}`);
	}
	return parse(out.split(BETWEEN));
}
