import { RTCPeerConnection, type RTCDataChannel } from 'werift';
import { afterEach, expect, it } from 'vitest';
import { takeInTurn } from '../../src/voice/in-turn';

const FIRST = 2;
const LAST = 1;
let open: RTCPeerConnection[] = [];
afterEach(async () => {
	await Promise.all(open.map((pc) => pc.close()));
	open = [];
});

/** A channel between two connections, and what arrives on it. */
async function connect() {
	const [server, bot] = (open = [new RTCPeerConnection(), new RTCPeerConnection()]);
	const sending = server.createDataChannel('_reliable');
	const got: string[] = [];
	const arrived = new Promise<RTCDataChannel>((resolve) =>
		bot.onDataChannel.subscribe((channel) => {
			takeInTurn(bot, channel);
			channel.onMessage.subscribe((data) => got.push(data.toString()));
			resolve(channel);
		})
	);
	await server.setLocalDescription(await server.createOffer());
	await bot.setRemoteDescription(server.localDescription!);
	await bot.setLocalDescription(await bot.createAnswer());
	await server.setRemoteDescription(bot.localDescription!);
	const channel = await arrived;
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const { receiver } = (bot.sctpTransport!.sctp as any).association;
	let tsn = receiver.lastReceivedTsn as number;
	/** As if it came from the server, in this order. */
	const receive = (streamSeqNum: number, flags: number, text: string) =>
		receiver.receiveDataChunk({
			type: 0,
			tsn: (tsn = (tsn + 1) >>> 0),
			streamId: channel.id,
			protocol: 51,
			streamSeqNum,
			flags,
			userData: Buffer.from(text)
		});
	const next = receiver.getInboundStream(channel.id).streamSequenceNumber as number;
	return { sending, got, receive, next, stream: receiver.getInboundStream(channel.id) };
}

it('takes messages by their number if the server sent them the wrong way round', async () => {
	const { got, receive, next, stream } = await connect();
	receive(next, FIRST | LAST, 'one');
	receive(next + 2, FIRST | LAST, 'three');
	receive(next + 1, FIRST, 'tw');
	expect(got).toEqual(['one']);
	receive(next + 1, LAST, 'o');
	expect(got).toEqual(['one', 'two', 'three']);
	// In pieces, and the other one before it.
	receive(next + 4, FIRST, 'fi');
	receive(next + 4, LAST, 've');
	receive(next + 3, FIRST | LAST, 'four');
	receive(next + 5, FIRST | LAST, 'six');
	expect(got.slice(3)).toEqual(['four', 'five', 'six']);
	expect(stream.reassembly).toEqual([]);
});

it('leaves what comes in order alone', async () => {
	const { sending, got } = await connect();
	await expect.poll(() => sending.readyState).toBe('open');
	const sent = Array.from({ length: 50 }, (_, i) => String(i).repeat(1 + i * 50));
	for (const text of sent) sending.send(text);
	await expect.poll(() => got.length).toBe(50);
	expect(got).toEqual(sent);
});
