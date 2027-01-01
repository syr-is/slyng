import { createHmac } from 'node:crypto';

/** What an authenticator app would show. `steps` looks 30 seconds ahead or back. */
export function appCode(secret: string, steps = 0): string {
	const bits = [...secret]
		.map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0'))
		.join('');
	const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
	const counter = Buffer.alloc(8);
	counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + steps));
	const mac = createHmac('sha1', key).update(counter).digest();
	const value = mac.readUInt32BE(mac[19] & 0xf) & 0x7fffffff;
	return String(value % 1_000_000).padStart(6, '0');
}
