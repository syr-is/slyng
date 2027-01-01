import createNative from 'opusscript/build/opusscript_native_wasm.js';

/**
 * Opus for 48 kHz stereo, with the library inside `opusscript`. Its own wrapper
 * puts samples at twice the address it reserved for them, so a handful of calls
 * in one program write over each other. It also keeps views of a memory that is
 * replaced when it grows, so here they are looked up each time.
 */
const RATE = 48_000;
const CHANNELS = 2;
const AUDIO = 2049;
/** 60 ms, the longest there is. Each byte of a sample gets two in there. */
const PCM_BYTES = ((RATE * 60) / 1000) * CHANNELS * 2 * 2;
const PACKET_BYTES = 1276 * 3;

let native: ReturnType<typeof createNative> | undefined;

class Opus {
	protected readonly lib = (native ??= createNative());
	protected readonly handler = new this.lib.OpusScriptHandler(RATE, CHANNELS, AUDIO);
	protected readonly pcm = this.lib._malloc(PCM_BYTES);
	protected readonly packet = this.lib._malloc(PACKET_BYTES);
	private isDeleted = false;

	/** Call it when done, as nothing else frees the memory. */
	delete(): void {
		if (this.isDeleted) return;
		this.isDeleted = true;
		this.lib.OpusScriptHandler.destroy_handler(this.handler);
		this.lib._free(this.pcm);
		this.lib._free(this.packet);
	}
}

const checked = (result: number): number => {
	if (result < 0) throw new Error(`Opus error ${result}`);
	return result;
};

export class OpusEncoder extends Opus {
	constructor(bitrate: number) {
		super();
		checked(this.handler._encoder_ctl(4002, bitrate));
		// Enough about each packet in the next one to fill in for a lost one.
		checked(this.handler._encoder_ctl(4012, 1));
		checked(this.handler._encoder_ctl(4014, 5));
	}

	/** One packet from 16 bit samples, at most 60 ms of them. */
	encode(pcm: Buffer): Buffer {
		const { lib } = this;
		if (pcm.length * 2 > PCM_BYTES) throw new RangeError('Too much sound for one packet');
		lib.HEAPU16.set(pcm, this.pcm / 2);
		const samples = pcm.length / CHANNELS / 2;
		const length = checked(this.handler._encode(this.pcm, pcm.length, this.packet, samples));
		return Buffer.from(lib.HEAPU8.subarray(this.packet, this.packet + length));
	}
}

export class OpusDecoder extends Opus {
	/** 16 bit samples. */
	decode(packet: Uint8Array): Buffer {
		const { lib } = this;
		if (packet.length > PACKET_BYTES) throw new RangeError('Too long for a packet');
		lib.HEAPU8.set(packet, this.packet);
		const samples = checked(this.handler._decode(this.packet, packet.length, this.pcm));
		const start = this.pcm / 2;
		return Buffer.from(lib.HEAPU16.subarray(start, start + samples * CHANNELS * 2));
	}
}
