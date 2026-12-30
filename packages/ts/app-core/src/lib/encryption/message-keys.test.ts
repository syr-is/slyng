import { readDeviceLog, trustedNow, type DeviceLog, type Signed } from '@slyng/types';
import { describe, expect, it } from 'vitest';
import {
	approvalCode,
	changeDevices,
	conversationCode,
	createDevice,
	createEpoch,
	importKey,
	openEpochKey,
	openFile,
	openHandover,
	openMessage,
	passKeyOn,
	readEpoch,
	sealFile,
	sealHandover,
	sealMessage,
	type Device
} from './message-keys';

const CHANNEL = 'channel:one';
const MAREN = 'did:maren';
const TEO = 'did:teo';
const payload = { text: 'the key is under the pot', at: '2026-05-01T10:00:00.000Z', reply_to: [], attachments: [] };
const about = { id: '6f1c2f0e-3a53-4d4c-9a53-1a0f6a0a7c11', kind: 'message' as const };

const read = async (did: string, entries: Signed[]) =>
	(await readDeviceLog(did, entries)) as DeviceLog;

async function account(did: string) {
	const device = await createDevice();
	return { device, log: await read(did, [await changeDevices(device, did, null, { add: device })]) };
}

async function extend(log: DeviceLog, by: Device, change: { add: Device } | { remove: string }) {
	return read(log.did, [...log.entries, await changeDevices(by, log.did, log, change)]);
}

async function conversation() {
	const [maren, teo] = await Promise.all([account(MAREN), account(TEO)]);
	const logs = [maren.log, teo.log];
	const made = await createEpoch(maren.device, CHANNEL, 1, [maren.log, teo.log]);
	const epoch = await readEpoch(made, CHANNEL, logs);
	if (!epoch) throw new Error('epoch refused');
	const sealed = made.keys.find((k) => k.device === teo.device.id)?.sealed ?? '';
	const bytes = await openEpochKey(teo.device, epoch, sealed, maren.device);
	return { maren, teo, logs, made, epoch, sealed, bytes, key: await importKey(bytes) };
}

describe('device log', () => {
	it('grows only by devices that are in it', async () => {
		const { device: first, log } = await account(MAREN);
		const [phone, stranger] = await Promise.all([createDevice(), createDevice()]);
		const two = await extend(log, first, { add: phone });
		expect([...trustedNow(two)]).toEqual([first.id, phone.id]);

		const forged = await changeDevices(stranger, MAREN, two, { add: stranger });
		expect((await read(MAREN, [...two.entries, forged])).head).toBe(two.head);

		// Signed by a device that was in, but isn't any more.
		const one = await extend(two, first, { remove: phone.id });
		expect((await extend(one, phone, { add: stranger })).head).toBe(one.head);
		// The first device can go too, without the account becoming another one.
		const without = await extend(two, phone, { remove: first.id });
		expect([...trustedNow(without)]).toEqual([phone.id]);
		expect(without.root).toBe(log.root);
	});

	it('belongs to one account and cannot be cut or edited', async () => {
		const { device, log } = await account(MAREN);
		expect(await readDeviceLog(TEO, log.entries)).toBeNull();
		const two = await extend(log, device, { add: await createDevice() });
		expect(await readDeviceLog(MAREN, two.entries.slice(1))).toBeNull();
		const [{ body, signature }] = log.entries;
		const edited = { body: body.replace('"at":"2', '"at":"3'), signature };
		expect(await readDeviceLog(MAREN, [edited])).toBeNull();
	});
});

describe('epochs', () => {
	it('are for the devices both people have', async () => {
		const { maren, teo, made, sealed, epoch } = await conversation();
		expect(made.keys.map((k) => k.device).sort()).toEqual([maren.device.id, teo.device.id].sort());
		const stranger = await createDevice();
		await expect(openEpochKey(stranger, epoch, sealed, maren.device)).rejects.toThrow();
	});

	it('are refused from anyone else, or for another conversation', async () => {
		const { maren, teo, logs, made } = await conversation();
		expect(await readEpoch(made, 'channel:two', logs)).toBeNull();
		const stranger = await createDevice();
		const forged = await createEpoch(stranger, CHANNEL, 2, [maren.log, teo.log]);
		expect(await readEpoch(forged, CHANNEL, logs)).toBeNull();
		const alone = await createEpoch(maren.device, CHANNEL, 2, [maren.log, maren.log]);
		expect(await readEpoch(alone, CHANNEL, logs)).toBeNull();
	});

	it('can be passed on, but not replaced', async () => {
		const { teo, epoch, bytes } = await conversation();
		const tablet = await createDevice();
		const passed = await passKeyOn(teo.device, tablet, epoch, bytes);
		expect(await openEpochKey(tablet, epoch, passed, teo.device)).toEqual(bytes);
		const other = crypto.getRandomValues(new Uint8Array(32));
		const swapped = await passKeyOn(teo.device, tablet, epoch, other);
		await expect(openEpochKey(tablet, epoch, swapped, teo.device)).rejects.toThrow();
	});
});

describe('messages', () => {
	it('open for the other person', async () => {
		const { maren, logs, epoch, key } = await conversation();
		const sent = await sealMessage(maren.device, epoch, key, MAREN, about, payload);
		expect(JSON.stringify(sent)).not.toContain('pot');
		expect(await openMessage(epoch, key, logs, MAREN, sent)).toEqual(payload);
	});

	it('cannot be changed, moved or put in the other mouth', async () => {
		const { maren, teo, logs, epoch, key } = await conversation();
		const sent = await sealMessage(maren.device, epoch, key, MAREN, about, payload);
		const refused = [
			() => openMessage(epoch, key, logs, TEO, sent),
			() => openMessage(epoch, key, logs, MAREN, { ...sent, kind: 'edit' }),
			() => openMessage(epoch, key, logs, MAREN, { ...sent, id: crypto.randomUUID() }),
			() => openMessage(epoch, key, logs, MAREN, { ...sent, device: teo.device.id }),
			() => openMessage(epoch, key, logs, MAREN, { ...sent, data: `A${sent.data.slice(1)}B` }),
			() => openMessage({ ...epoch, channel: 'channel:two' }, key, logs, MAREN, sent)
		];
		for (const attempt of refused) await expect(attempt()).rejects.toThrow();

		// Teo holds the same key, and still can't write as Maren.
		const forged = await sealMessage(teo.device, epoch, key, MAREN, about, payload);
		await expect(openMessage(epoch, key, logs, MAREN, forged)).rejects.toThrow();
	});

	it('hide their length', async () => {
		const { maren, epoch, key } = await conversation();
		const say = (text: string) =>
			sealMessage(maren.device, epoch, key, MAREN, about, { ...payload, text });
		expect((await say('yes')).data).toHaveLength((await say('rather not')).data.length);
	});
});

it('files open with their key only', async () => {
	const { blob, key } = await sealFile(new Blob(['a plan']));
	const sealed = await blob.arrayBuffer();
	expect(new TextDecoder().decode(sealed)).not.toContain('plan');
	expect(new TextDecoder().decode(await openFile(sealed, key))).toBe('a plan');
	await expect(openFile(sealed, 'A'.repeat(43))).rejects.toThrow();
});

it('a handover opens on the new device only', async () => {
	const [old, fresh, other] = await Promise.all([createDevice(), createDevice(), createDevice()]);
	const sealed = await sealHandover(old, fresh, { people: [] });
	expect(await openHandover(fresh, old, sealed)).toEqual({ people: [] });
	await expect(openHandover(other, old, sealed)).rejects.toThrow();
});

it('codes match only for the same accounts and devices', async () => {
	const people = [
		{ did: MAREN, root: 'a' },
		{ did: TEO, root: 'b' }
	];
	const code = await conversationCode(people);
	expect(code).toHaveLength(6);
	expect(await conversationCode([...people].reverse())).toEqual(code);
	expect(await conversationCode([people[0], { did: TEO, root: 'c' }])).not.toEqual(code);
	expect(await approvalCode('a', 'x')).toHaveLength(4);
	expect(await approvalCode('a', 'x')).not.toEqual(await approvalCode('b', 'x'));
});
