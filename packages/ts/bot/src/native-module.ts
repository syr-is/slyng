/** Loads `@slyng/bot-media`, which does calls in Rust for those who ask for it. */

import { createRequire } from 'node:module';
import { SlyngError } from './errors';
import { version } from '../package.json';

/** JSON where it says so. Errors have JSON with `code` and `message` as their text. */
export interface NativeEvent {
	key: number;
	name: string;
	values: string;
	data?: Buffer;
}

export interface NativeOutput {
	write(data: Uint8Array, time: number): void;
	close(): Promise<void>;
}

export interface NativeCall {
	readonly did: string;
	readonly isConnected: boolean;
	readonly isClosed: boolean;
	/** JSON. */
	readonly members: string;
	readonly code: string[];
	readonly undecryptable: number;
	/** JSON. */
	readonly stats: string;
	readonly showing: number | null;
	readonly playerState: 'idle' | 'buffering' | 'playing' | 'paused';
	readonly canPause: boolean;
	readonly canSeek: boolean;
	listen(audio: boolean, video: boolean): void;
	breakOff(all: boolean): void;
	leave(reason: string): void;
	leaveAndWait(reason: string): Promise<void>;
	pause(): void;
	resume(): void;
	seek(position: number): void;
	publish(
		key: number,
		codec: string,
		name: string,
		width: number,
		height: number,
		bitrate: number
	): Promise<NativeOutput>;
}

export interface NativeFeeder {
	feed(data: Buffer): Promise<boolean>;
	end(): void;
}

export interface NativePlayback {
	readonly state: 'idle' | 'buffering' | 'playing' | 'paused';
	readonly source: number | null;
	readonly position: number;
	readonly duration: number | null;
	readonly isLive: boolean;
	readonly canSeek: boolean;
	readonly canPause: boolean;
	readonly volume: number;
	readonly calls: number[];
	isWatched(call?: NativeCall): boolean;
	setVolume(volume: number): void;
	pause(): void;
	resume(): void;
	seek(position: number): void;
	play(
		tag: number,
		options: string,
		address?: string | null,
		input?: string[] | null,
		feeder?: NativeFeeder | null
	): Promise<void>;
	stop(): Promise<void>;
	attach(call: NativeCall): void;
	detach(call: NativeCall): Promise<void>;
}

export interface NativeHost {
	key(): number;
	/** Has to be called until there is nothing, or Rust doesn't say when there is more. */
	take(): NativeEvent | null;
	waiting(): number;
	answer(id: number, url: string, token: string): void;
	refuse(id: number, code: string | null, message: string): void;
	join(key: number, channelId: string, audio: boolean, video: boolean): Promise<NativeCall>;
	player(key: number, call: NativeCall): NativePlayback;
	broadcast(key: number): NativePlayback;
}

export interface NativeModule {
	VERSION: string;
	Host: new (wake: () => void) => NativeHost;
	Feeder: new () => NativeFeeder;
}

const NAME = '@slyng/bot-media';
let loaded: NativeModule | null = null;

/** Throws rather than fall back to TypeScript, which might go unnoticed. */
export function loadNative(): NativeModule {
	if (loaded) return loaded;
	let found: NativeModule;
	try {
		// One is for `import`, the other for `require`.
		const from = import.meta.url ?? __filename;
		found = createRequire(from)(NAME) as NativeModule;
	} catch (error) {
		const why = (error as Error).message.split('\n')[0];
		throw new SlyngError('native_unavailable', `${NAME} can't be loaded: ${why}`);
	}
	if (found.VERSION !== version) {
		const both = `${NAME} is version ${found.VERSION} and @slyng/bot ${version}`;
		throw new SlyngError('native_unavailable', `${both}, which have to be the same`);
	}
	return (loaded = found);
}
