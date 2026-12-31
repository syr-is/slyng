import OpusScript from 'opusscript';

export interface AudioDecoder {
	/** Samples from -1 to 1 at 48 kHz, for the left and the right. */
	decode(packet: Uint8Array): [left: Float32Array, right: Float32Array];
	close(): void;
}

/** Turns someone's Opus packets into samples. Each track needs its own. */
export function createAudioDecoder(): AudioDecoder {
	const decoder = new OpusScript(48_000, 2);
	return {
		decode(packet) {
			const pcm = decoder.decode(Buffer.from(packet));
			const left = new Float32Array(pcm.length / 4);
			const right = new Float32Array(pcm.length / 4);
			for (let i = 0; i < left.length; i++) {
				left[i] = pcm.readInt16LE(i * 4) / 32768;
				right[i] = pcm.readInt16LE(i * 4 + 2) / 32768;
			}
			return [left, right];
		},
		close: () => decoder.delete()
	};
}
