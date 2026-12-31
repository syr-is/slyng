import { Vp8Packetizer, type RtpPacket } from 'werift';
import { describe, expect, it, vi } from 'vitest';
import { Vp8Assembler } from '../../src/voice/vp8';

const frame = (first: number, size: number) => Buffer.alloc(size, 7).fill(first, 0, 1);

/** A keyframe and four frames after it, across the end of the sequence numbers. */
function stream() {
	const packets = new Vp8Packetizer({ sequenceNumber: 65_533 });
	const frames = [0, 1, 1, 1, 1].map((first, i) => frame(first, 3000 + i));
	return { frames, packets: frames.flatMap((f, i) => packets.packetize(f, i * 3000)) };
}

const run = (assembler: Vp8Assembler, packets: RtpPacket[]) =>
	packets.flatMap((p) => assembler.push(p)).map((f) => f.data);

describe('Vp8Assembler', () => {
	it('puts frames back together, whatever order they come in', () => {
		const { frames, packets } = stream();
		const [first, ...rest] = packets;
		const jumbled = [first, ...rest.map((_, i) => rest[i ^ 1] ?? rest[i])];
		expect(run(new Vp8Assembler(() => {}), packets)).toEqual(frames);
		expect(run(new Vp8Assembler(() => {}), jumbled)).toEqual(frames);
	});

	it('waits for a keyframe to start with', () => {
		const { packets } = stream();
		const lost = vi.fn();
		expect(run(new Vp8Assembler(lost), packets.slice(3))).toEqual([]);
		expect(lost).toHaveBeenCalled();
	});

	it('starts over at a keyframe when a packet never comes', () => {
		const packets = new Vp8Packetizer();
		const assembler = new Vp8Assembler(() => {});
		const [, ...rest] = packets.packetize(frame(0, 5000), 0);
		run(assembler, packets.packetize(frame(0, 100), 1));
		run(assembler, rest);
		packets.packetize(frame(1, 100), 2);
		for (let i = 0; i < 600; i++) run(assembler, packets.packetize(frame(1, 100), 3 + i));
		const next = frame(0, 4000);
		expect(run(assembler, packets.packetize(next, 1000))).toEqual([next]);
	});
});
