/** Reads the encoded frames out of what ffmpeg writes. */

import type { Readable } from 'node:stream';
import { h264Units } from './frame-crypto';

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

/**
 * Bare pictures, each with a line of text in front. `header` is the line at the
 * start, which an encoder needs as well. It may come without any picture, and
 * then isn't told.
 */
export async function* readRaw(
	stream: Readable,
	onHeader: (picture: { width: number; height: number; header: Buffer }) => void
): AsyncGenerator<Encoded> {
	const read = reader(stream);
	const start: Buffer[] = [];
	for (let byte = await read(1); byte && byte[0] !== 10; byte = await read(1)) start.push(byte);
	const header = Buffer.concat([...start, Buffer.from('\n')]);
	const [, width, height, fps, per] =
		/ W(\d+) H(\d+) F(\d+):(\d+)/.exec(header.toString('latin1')) ?? [];
	if (!width) return;
	const [w, h] = [+width, +height];
	const size = w * h + 2 * Math.ceil(w / 2) * Math.ceil(h / 2);
	for (let count = 0; ; count++) {
		// With its line, which is always the same, so it can go on as it is.
		const data = await read('FRAME\n'.length + size);
		if (!data) return;
		if (!count) onHeader({ width: +width, height: +height, header });
		yield { data, time: (count * 1000 * +per) / +fps };
	}
}

const DELIMITER = 9;
const EXTRA = 6;

/**
 * H.264 as it comes out of an encoder that marks where each picture starts.
 * There are no times in it, so `time` only counts.
 */
export async function* readH264(stream: Readable): AsyncGenerator<Encoded> {
	const mark = Buffer.from([0, 0, 0, 1, DELIMITER]);
	const picture = (data: Buffer) => {
		const kept = h264Units(data).filter((unit) => ![DELIMITER, EXTRA].includes(unit[0] & 0x1f));
		return Buffer.concat(kept.flatMap((unit) => [mark.subarray(0, 4), unit]));
	};
	let held: Buffer = Buffer.alloc(0);
	let time = 0;
	for await (const chunk of stream as AsyncIterable<Buffer>) {
		let searched = Math.max(1, held.length - mark.length);
		held = held.length ? Buffer.concat([held, chunk]) : chunk;
		for (let at = held.indexOf(mark, searched); at > 0; at = held.indexOf(mark, searched)) {
			yield { data: picture(held.subarray(0, at)), time: time++ };
			held = held.subarray(at);
			searched = 1;
		}
	}
	if (held.length) yield { data: picture(held), time };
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
