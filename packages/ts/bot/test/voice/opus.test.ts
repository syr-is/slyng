import { expect, it } from 'vitest';
import { OpusDecoder, OpusEncoder } from '../../src/voice/opus';

const tone = (hertz: number) => {
	const pcm = Buffer.alloc(960 * 4);
	for (let i = 0; i < 960; i++) {
		const sample = Math.round(8000 * Math.sin((i * hertz * 2 * Math.PI) / 48_000));
		pcm.writeInt16LE(sample, i * 4);
		pcm.writeInt16LE(sample, i * 4 + 2);
	}
	return pcm;
};

it('keeps the sound of many calls apart', () => {
	// 20 ms of these is a whole number of waves, so packets fit together.
	const hertz = [500, 1000, 2000];
	const all = Array.from({ length: 180 }, (_, i) => ({
		pcm: tone(hertz[i % 3]),
		encoder: new OpusEncoder(128_000),
		decoder: new OpusDecoder(),
		heard: Buffer.alloc(0) as Buffer
	}));
	for (let i = 0; i < 5; i++) {
		for (const one of all) one.heard = one.decoder.decode(one.encoder.encode(one.pcm));
	}
	const crossings = (pcm: Buffer) => {
		let count = 0;
		for (let at = 4; at < pcm.length; at += 4) {
			if (pcm.readInt16LE(at - 4) < 0 !== pcm.readInt16LE(at) < 0) count++;
		}
		return count;
	};
	all.forEach(({ heard, encoder, decoder }, i) => {
		expect(heard).toHaveLength(960 * 4);
		// 20 ms have two crossings for each wave.
		expect(Math.abs(crossings(heard) - hertz[i % 3] / 25)).toBeLessThanOrEqual(2);
		encoder.delete();
		decoder.delete();
		decoder.delete();
	});
});
