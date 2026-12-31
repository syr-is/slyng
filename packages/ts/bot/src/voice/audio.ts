import { OpusDecoder } from 'opus-decoder';

export interface AudioDecoder {
	/** Samples from -1 to 1 at 48 kHz, one array for each channel. */
	decode(packet: Uint8Array): Float32Array[];
	close(): void;
}

/** Turns someone's Opus packets into samples. Each track needs its own. */
export async function createAudioDecoder(): Promise<AudioDecoder> {
	const decoder = new OpusDecoder();
	await decoder.ready;
	return {
		decode: (packet) => decoder.decodeFrame(packet).channelData,
		close: () => decoder.free()
	};
}
