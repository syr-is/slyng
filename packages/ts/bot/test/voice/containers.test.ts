import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { readIvf, readPcm, type Encoded } from '../../src/voice/containers';

/** In pieces of seven bytes, so nothing arrives whole. */
const slowly = (bytes: Buffer) =>
	Readable.from(
		Array.from({ length: Math.ceil(bytes.length / 7) }, (_, i) => bytes.subarray(i * 7, i * 7 + 7))
	);

async function all(frames: AsyncIterable<Encoded>) {
	const out: Encoded[] = [];
	for await (const frame of frames) out.push(frame);
	return out;
}

describe('containers', () => {
	it('reads VP8 frames and their times from IVF', async () => {
		const header = Buffer.alloc(32);
		header.writeUInt32LE(30, 16);
		header.writeUInt32LE(1, 20);
		const frames = [0, 3].map((pts) => {
			const head = Buffer.alloc(12);
			head.writeUInt32LE(50 + pts, 0);
			head.writeBigUInt64LE(BigInt(pts), 4);
			return Buffer.concat([head, Buffer.alloc(50 + pts, pts)]);
		});
		const read = await all(readIvf(slowly(Buffer.concat([header, ...frames]))));
		expect(read).toEqual([
			{ data: Buffer.alloc(50, 0), time: 0 },
			{ data: Buffer.alloc(53, 3), time: 100 }
		]);
	});

	it('cuts samples into packets of 20 ms, and fills up the last', async () => {
		const read = await all(readPcm(slowly(Buffer.alloc(3840 * 2 + 100, 7))));
		expect(read.map((p) => [p.data.length, p.time])).toEqual([
			[3840, 0],
			[3840, 20],
			[3840, 40]
		]);
		expect([read[2].data[99], read[2].data[100]]).toEqual([7, 0]);
	});
});
