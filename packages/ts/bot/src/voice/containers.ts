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

/** Opus in Ogg, with every packet 20 ms long. */
export async function* readOggOpus(stream: Readable): AsyncGenerator<Encoded> {
	const read = reader(stream);
	let packet: Buffer[] = [];
	// The first two packets describe the stream.
	let index = -2;
	for (let head = await read(27); head; head = await read(27)) {
		const lacing = await read(head[26]);
		if (!lacing) return;
		for (const size of lacing) {
			const part = await read(size);
			if (!part) return;
			packet.push(part);
			if (size === 255) continue;
			if (index >= 0) yield { data: Buffer.concat(packet), time: index * PACKET_MS };
			index++;
			packet = [];
		}
	}
}
