import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { readIvf, readOggOpus, type Encoded } from './containers';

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

	it('reads Opus packets from Ogg, also ones split over pages', async () => {
		const page = (lacing: number[], fill: number) => {
			const head = Buffer.alloc(27);
			head.write('OggS');
			head[26] = lacing.length;
			const size = lacing.reduce((a, b) => a + b, 0);
			return Buffer.concat([head, Buffer.from(lacing), Buffer.alloc(size, fill)]);
		};
		const file = [page([19], 0), page([30], 0), page([5, 255], 1), page([10, 4], 1)];
		const read = await all(readOggOpus(slowly(Buffer.concat(file))));
		expect(read.map((p) => [p.data.length, p.time])).toEqual([
			[5, 0],
			[265, 20],
			[4, 40]
		]);
	});
});
