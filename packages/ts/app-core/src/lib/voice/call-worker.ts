/**
 * LiveKit's encryption worker, with one thing added: a copy of what it has
 * decrypted for the tracks that `rewind` keeps. LiveKit still holds the keys
 * and does all the decrypting. We only see what it hands to the decoder, so a
 * frame that it refuses never gets here.
 */

import 'livekit-client/e2ee-worker';
import type { FromTap, ToTap } from './rewind-tap';

type Frame = RTCEncodedVideoFrame | RTCEncodedAudioFrame;
type Writable = WritableStream<Frame>;

interface ScriptTransformer {
	readonly readable: ReadableStream<Frame>;
	readonly writable: Writable;
	readonly options: { kind: string; trackId: string };
	generateKeyFrame?(): Promise<unknown>;
}

interface CallWorker {
	onmessage: ((event: MessageEvent) => void) | null;
	onrtctransform?: ((event: { transformer: ScriptTransformer }) => void) | null;
}

const worker = self as unknown as CallWorker;

/** Which tracks the page wants a copy of, and under which number. */
const kept = new Map<string, number>();
let page: MessagePort | undefined;
/** What we send, in browsers that do it this way. */
const senders = new Map<string, ScriptTransformer>();

function copy(track: string, frame: Frame): void {
	const run = kept.get(track);
	if (run === undefined || !page || !frame.data.byteLength) return;
	// The decoder takes the original.
	const data = frame.data.slice(0);
	const message: FromTap = {
		run,
		at: performance.timeOrigin + performance.now(),
		rtp: (frame.getMetadata() as { rtpTimestamp?: number }).rtpTimestamp ?? frame.timestamp,
		key: !('type' in frame) || frame.type === 'key',
		data
	};
	page.postMessage(message, [data]);
}

/** Goes between LiveKit and the decoder. */
function tapped(track: string, decoder: Writable): Writable {
	const { readable, writable } = new TransformStream<Frame, Frame>({
		transform(frame, controller) {
			copy(track, frame);
			controller.enqueue(frame);
		}
	});
	// LiveKit gets the same error, and deals with it.
	readable.pipeTo(decoder).catch(() => {});
	return writable;
}

const livekitMessage = worker.onmessage!;
worker.onmessage = (event) => {
	const { kind, data } = event.data as { kind: string; data: Record<string, unknown> };
	if (kind === 'tap') {
		page = event.ports[0];
		page.onmessage = ({ data }: MessageEvent<ToTap>) => {
			if (data.run === null) kept.delete(data.track);
			else kept.set(data.track, data.run);
		};
		return;
	}
	if (kind === 'keyframe') {
		void senders.get(data.track as string)?.generateKeyFrame?.().catch(() => {});
		return;
	}
	if (kind !== 'decode') return livekitMessage(event);
	const writableStream = tapped(data.trackId as string, data.writableStream as Writable);
	livekitMessage({ data: { kind, data: { ...data, writableStream } } } as MessageEvent);
};

const livekitTransform = worker.onrtctransform;
if (livekitTransform) {
	worker.onrtctransform = (event) => {
		const { readable, writable, options } = event.transformer;
		if (options.kind !== 'decode') {
			senders.set(options.trackId, event.transformer);
			return livekitTransform(event);
		}
		livekitTransform({
			transformer: { readable, writable: tapped(options.trackId, writable), options }
		});
	};
}
