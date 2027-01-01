import type { RTCDataChannel, RTCPeerConnection } from 'werift';

interface Chunk {
	flags: number;
	streamSeqNum: number;
}
interface Stream {
	reassembly: Chunk[];
	/** Of the message to hand over next. */
	streamSequenceNumber: number;
	popMessage(): unknown;
}

const UNORDERED = 4;

/**
 * LiveKit's server numbers messages that it sends at the same moment in one
 * order and sends them in another. Browsers sort that out, but werift looks
 * only at the first one it has, and waits for the one before it forever, even
 * if that is next in line. Nothing else would arrive on this channel again.
 */
export function takeInTurn(pc: RTCPeerConnection, channel: RTCDataChannel): void {
	// Not public, so the version of werift is fixed, and a test looks for this.
	const sctp = pc.sctpTransport?.sctp as unknown as
		| { association?: { receiver?: { inboundStreams?: Map<number, Stream> } } }
		| undefined;
	const stream = sctp?.association?.receiver?.inboundStreams?.get(channel.id);
	if (!stream?.popMessage) throw new Error('This version of werift is not supported');
	const pop = stream.popMessage.bind(stream);
	stream.popMessage = () => {
		const first = pop();
		if (first) return first;
		const all = stream.reassembly;
		const isNext = ({ flags, streamSeqNum }: Chunk) =>
			!(flags & UNORDERED) && streamSeqNum === stream.streamSequenceNumber;
		const next = all.filter(isNext);
		if (!next.length || next.length === all.length) return undefined;
		const others = all.filter((chunk) => !isNext(chunk));
		stream.reassembly = next;
		const message = pop();
		stream.reassembly = message ? others : all;
		return message;
	};
}
