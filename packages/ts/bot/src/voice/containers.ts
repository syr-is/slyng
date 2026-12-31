/** Reads the encoded frames out of what ffmpeg writes. */

import type { Readable } from 'node:stream';

export interface Encoded {
	data: Buffer;
	/** Milliseconds from the start. */
	time: number;
}

/** Hands out exact numbers of bytes, and null at the end. */
function reader(stream: Readable) {
	const chunks = stream[Symbol.asyncIterator]() as AsyncIterator<Buffer>;
	let held: Buffer = Buffer.alloc(0);
	return async (length: number): Promise<Buffer | null> => {
		const parts = [held];
		let total = held.length;
		while (total < length) {
			const { value, done } = await chunks.next();
			if (done) return null;
			parts.push(value);
			total += value.length;
		}
		const all = parts.length > 1 ? Buffer.concat(parts) : held;
		held = all.subarray(length);
		return all.subarray(0, length);
	};
}

export async function* readIvf(stream: Readable): AsyncGenerator<Encoded> {
	const read = reader(stream);
	const header = await read(32);
	if (!header) return;
	const msPerTick = (1000 * header.readUInt32LE(20)) / header.readUInt32LE(16);
	for (let head = await read(12); head; head = await read(12)) {
		const data = await read(head.readUInt32LE(0));
		if (!data) return;
		yield { data, time: Number(head.readBigUInt64LE(4)) * msPerTick };
	}
}

const PACKET_MS = 20;
/** One packet of 16 bit stereo at 48 kHz. */
const PACKET_BYTES = 48 * PACKET_MS * 2 * 2;

/** Bare samples, in pieces of 20 ms. The last one is filled up with silence. */
export async function* readPcm(stream: Readable): AsyncGenerator<Encoded> {
	let held: Buffer = Buffer.alloc(0);
	let time = 0;
	for await (const chunk of stream as AsyncIterable<Buffer>) {
		held = held.length ? Buffer.concat([held, chunk]) : chunk;
		for (; held.length >= PACKET_BYTES; time += PACKET_MS) {
			yield { data: held.subarray(0, PACKET_BYTES), time };
			held = held.subarray(PACKET_BYTES);
		}
	}
	if (held.length) yield { data: Buffer.concat([held], PACKET_BYTES), time };
}
