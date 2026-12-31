/** Turns what someone wants to open into arguments for ffmpeg, once checked. */

import type { Readable } from 'node:stream';
import { GATED, gateAddress, throughGate } from './gate';
import { checkSource, type SourceRules } from './source';

/**
 * A path or address, a stream of a file's bytes, or your own ffmpeg arguments
 * up to and including `-i`. Those last ones aren't checked at all.
 */
export type PlaySource = string | URL | Readable | { input: string[] };

export interface SourceOptions extends SourceRules {
	/** What to tell web servers we are. */
	userAgent?: string;
	/** Where ffmpeg is, if not where the system looks for programs. */
	ffmpeg?: string;
}

export interface Input {
	/** ffmpeg's arguments up to `-i`, given where to start. */
	args(start: number, tolerant: boolean): string[];
	env?: Record<string, string>;
	stream?: Readable;
	remote: boolean;
	/** Can be opened again, at another place. */
	seekable: boolean;
	/** Has more than one input in it, maybe. */
	anyInput: boolean;
}

const NETWORK = 'http,https,tcp,tls,crypto';

export async function openInput(source: PlaySource, options: SourceOptions): Promise<Input> {
	const input = { remote: false, seekable: false, anyInput: false };
	if (typeof source !== 'string' && !(source instanceof URL)) {
		if ('input' in source) return { ...input, args: () => source.input, anyInput: true };
		const args = () => ['-protocol_whitelist', 'pipe,crypto', '-i', 'pipe:0'];
		return { ...input, args, stream: source };
	}
	const { input: address, remote } = await checkSource(source, options);
	const gated = remote && !options.allowLocal;
	return {
		remote,
		seekable: true,
		anyInput: false,
		env: gated ? { http_proxy: await gateAddress(), no_proxy: '' } : undefined,
		args: (start, tolerant) => [
			...['-protocol_whitelist', gated ? GATED : remote ? NETWORK : 'file,crypto'],
			...(remote
				? [
						...['-rw_timeout', '15000000', '-reconnect', '1', '-reconnect_streamed', '1'],
						...['-reconnect_delay_max', '5'],
						...(options.userAgent ? ['-user_agent', options.userAgent] : [])
					]
				: []),
			// It can't open files whatever they are called, so any name will do.
			...(tolerant ? ['-allowed_extensions', 'ALL', '-extension_picky', '0'] : []),
			...(start > 0 ? ['-ss', (start / 1000).toFixed(3)] : []),
			...['-i', gated ? throughGate(address) : address]
		]
	};
}
