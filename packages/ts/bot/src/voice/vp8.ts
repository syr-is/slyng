/** Puts the packets of a VP8 stream back together into frames. */

import { Vp8RtpPayload, type RtpPacket } from 'werift';
import { isKeyframe } from './frame-crypto';

export interface Vp8Frame {
	data: Buffer;
	/** RTP time, at 90 kHz. */
	timestamp: number;
}

/** Give up on a missing packet after this many newer ones. */
const PATIENCE = 512;

/** How far `a` is ahead of `b`, for sequence numbers that wrap around. */
const ahead = (a: number, b: number) => ((a - b + 0x18000) & 0xffff) - 0x8000;

interface Part {
	payload: Buffer;
	start: boolean;
	last: boolean;
	timestamp: number;
}

export class Vp8Assembler {
	private readonly parts = new Map<number, Part>();
	/** The packet the next frame starts with. Unset until a keyframe. */
	private next?: number;

	/** `onLost` is called, maybe often, while only a keyframe can get things going. */
	constructor(private readonly onLost: () => void) {}

	push({ header, payload }: RtpPacket): Vp8Frame[] {
		let vp8: Vp8RtpPayload;
		try {
			vp8 = Vp8RtpPayload.deSerialize(payload);
		} catch {
			return [];
		}
		const part: Part = {
			payload: vp8.payload,
			start: vp8.sBit === 1 && vp8.pid === 0,
			last: header.marker,
			timestamp: header.timestamp
		};
		if (this.next === undefined) {
			if (!part.start || !part.payload.length || !isKeyframe(part.payload)) {
				this.onLost();
				return [];
			}
			this.next = header.sequenceNumber;
		}
		if (ahead(header.sequenceNumber, this.next) < 0) return [];
		this.parts.set(header.sequenceNumber, part);

		const frames: Vp8Frame[] = [];
		for (let frame = this.take(); frame; frame = this.take()) frames.push(frame);
		if (!frames.length && this.parts.size > PATIENCE) this.reset();
		return frames;
	}

	private take(): Vp8Frame | null {
		const payloads: Buffer[] = [];
		for (let seq = this.next!; ; seq = (seq + 1) & 0xffff) {
			const part = this.parts.get(seq);
			if (!part) return null;
			payloads.push(part.payload);
			if (!part.last) continue;
			for (let used = this.next!; used !== seq; used = (used + 1) & 0xffff) this.parts.delete(used);
			this.parts.delete(seq);
			this.next = (seq + 1) & 0xffff;
			return { data: Buffer.concat(payloads), timestamp: part.timestamp };
		}
	}

	private reset(): void {
		this.parts.clear();
		this.next = undefined;
		this.onLost();
	}
}
