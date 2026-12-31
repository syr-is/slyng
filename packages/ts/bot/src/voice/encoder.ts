/** Encodes one version of the picture, and lets it out when it is due. */

import type { Encoded } from './containers';
import { runEncoder, type RawSize, type Version } from './ffmpeg';

/** Let a slow computer leave out pictures rather than fall behind. */
const MAX_WAITING = 45;

export class PictureEncoder {
	private readonly encoder;
	/** Times of the pictures being encoded. */
	private readonly fed: number[] = [];
	private readonly ready: Encoded[] = [];
	private readonly due: { time: number; at: number }[] = [];
	private next = -Infinity;

	constructor(
		{ header }: RawSize,
		private readonly version: Version,
		private readonly write: (data: Buffer, at: number) => void,
		onFail: (reason: string) => void,
		ffmpeg?: string
	) {
		this.encoder = runEncoder(version, ffmpeg);
		this.encoder.stdin.write(header);
		void this.encoder.failed.then(onFail);
		void this.read();
	}

	/** A bare picture, ahead of time. */
	feed({ data, time }: Encoded): void {
		// Fewer a second than the source has.
		if (time < this.next - 1) return;
		this.next = Math.max(this.next + 1000 / this.version.fps, time);
		if (this.encoder.stdin.writableLength > data.length * MAX_WAITING) return;
		this.fed.push(time);
		this.encoder.stdin.write(data);
	}

	/** The picture of this time belongs on the screen now. */
	show(time: number, at: number): void {
		this.due.push({ time, at });
		this.flush();
	}

	stop(): void {
		this.encoder.kill();
	}

	private async read(): Promise<void> {
		try {
			for await (const { data } of this.encoder.frames) {
				this.ready.push({ data, time: this.fed.shift()! });
				this.flush();
			}
		} catch {
			// The pipe broke, which `failed` explains.
		}
	}

	private flush(): void {
		for (let [first] = this.ready; first; [first] = this.ready) {
			while (this.due.length && this.due[0].time < first.time) this.due.shift();
			if (!this.due.length) return;
			this.write(first.data, this.due[0].at);
			this.ready.shift();
		}
	}
}
