declare module 'opusscript/build/opusscript_native_wasm.js' {
	interface Handler {
		_encode(pcm: number, bytes: number, packet: number, samples: number): number;
		_decode(packet: number, bytes: number, pcm: number): number;
		_encoder_ctl(ctl: number, value: number): number;
	}
	interface Native {
		HEAPU8: Uint8Array;
		HEAPU16: Uint16Array;
		_malloc(bytes: number): number;
		_free(address: number): void;
		OpusScriptHandler: {
			new (rate: number, channels: number, application: number): Handler;
			destroy_handler(handler: Handler): void;
		};
	}
	export default function createNative(): Native;
}
