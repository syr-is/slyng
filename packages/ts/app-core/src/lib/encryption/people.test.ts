import { readDeviceLog, type DeviceLog, type Signed } from '@slyng/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { KnownPerson } from './key-store';
import { version1, type OldDevice } from './__tests__/version-1';
import { changeDevices, createDevice, takeOver, type CurrentDevice } from './message-keys';
import { acceptPerson, meetMyself, meetPerson } from './people';

const { known } = vi.hoisted(() => ({ known: new Map<string, KnownPerson>() }));
vi.mock('./key-store', () => ({
	loadPerson: async (_me: string, did: string) => known.get(did),
	savePerson: async (_me: string, person: KnownPerson) => void known.set(person.did, person)
}));

const ME = 'did:maren';
const TEO = 'did:teo';

async function begin(did: string): Promise<{ device: CurrentDevice; log: Signed[] }> {
	const device = await createDevice();
	return { device, log: [await changeDevices(device, did, null, { add: device })] };
}

const served = (did: string, logs: Signed[][], former: string | null = null) => ({ did, former, logs });

beforeEach(() => known.clear());

describe('someone else', () => {
	it('is the log the code is made from, not one slipped in before it', async () => {
		const [fake, real] = await Promise.all([begin(TEO), begin(TEO)]);
		const logs = served(TEO, [fake.log, real.log]);
		for (const hold of [false, true]) {
			const person = await meetPerson(ME, logs, hold);
			expect(person.logs.map((l) => l.entries)).toEqual([real.log]);
			expect(person.offered).toEqual([]);
		}
		expect(known.get(TEO)?.logs).toEqual([real.log]);
		const again = await meetPerson(ME, logs, true);
		expect(again.logs.map((l) => l.entries)).toEqual([real.log]);
	});

	it('keeps the earlier log after an accepted reset, and no other', async () => {
		const [first, fake, second] = await Promise.all([begin(TEO), begin(TEO), begin(TEO)]);
		await meetPerson(ME, served(TEO, [first.log]), true);
		const all = served(TEO, [first.log, fake.log, second.log]);
		const changed = await meetPerson(ME, all, true);
		expect(changed.logs.map((l) => l.entries)).toEqual([first.log]);
		expect(changed.offered).toHaveLength(2);
		await acceptPerson(ME, changed);
		const after = await meetPerson(ME, all, true);
		expect(after.logs.map((l) => l.entries)).toEqual([first.log, second.log]);
		expect(after.offered).toEqual([]);
	});
});

describe('yourself', () => {
	it('is believed when this device began the log, whichever tab sent it', async () => {
		const { device, log } = await begin(ME);
		const { logs, offered } = await meetMyself(device.id, served(ME, [log]));
		expect(logs.map((l) => l.entries)).toEqual([log]);
		expect(offered).toEqual([]);
	});

	it('has to be confirmed when another device began it', async () => {
		const [mine, other] = await Promise.all([begin(ME), begin(ME)]);
		const { logs, offered } = await meetMyself(mine.device.id, served(ME, [mine.log, other.log]));
		expect(logs).toEqual([]);
		expect(offered.at(-1)?.entries).toEqual(other.log);
		expect(known.size).toBe(0);
	});
});

describe('a log that takes over', () => {
	const NOW = 'did:teo-now';
	const old = version1();

	async function beginOld(did: string): Promise<{ device: OldDevice; log: Signed[] }> {
		const device = await old.device();
		return { device, log: [(await old.entry(device, did, null, { add: device })).signed] };
	}
	const read = async (did: string, log: Signed[]) => (await readDeviceLog([did], log)) as DeviceLog;
	/** `did` goes on from `log`, signed by `by`. */
	async function next(by: OldDevice | CurrentDevice, from: DeviceLog, did = from.did) {
		const device = await createDevice();
		return { device, log: [await takeOver(by, device, did, from)] };
	}
	const entriesOf = (logs: DeviceLog[]) => logs.map((l) => l.entries);

	it.each([
		['the same ID', TEO, null],
		['a new ID', NOW, TEO]
	])('is the same person, under %s', async (_, did, former) => {
		const first = await beginOld(TEO);
		await meetPerson(ME, served(TEO, [first.log]), true);
		const second = await next(first.device, await read(TEO, first.log), did);
		const all = served(did, [first.log, second.log], former);
		for (let look = 0; look < 2; look++) {
			const { logs, offered } = await meetPerson(ME, all, true);
			expect(entriesOf(logs)).toEqual([first.log, second.log]);
			expect(offered).toEqual([]);
		}
		expect(known.get(did)?.logs).toEqual([first.log, second.log]);
	});

	it('can do so twice before we look: for the new keys, then for the new ID', async () => {
		const first = await beginOld(TEO);
		await meetPerson(ME, served(TEO, [first.log]), true);
		const second = await next(first.device, await read(TEO, first.log));
		// An ID change keeps the device.
		const third = [await takeOver(second.device, second.device, NOW, await read(TEO, second.log))];
		const all = served(NOW, [first.log, second.log, third], TEO);
		const { logs, offered } = await meetPerson(ME, all, true);
		expect(entriesOf(logs)).toEqual([first.log, second.log, third]);
		expect(offered).toEqual([]);

		// Whoever never met them believes the newest, and what it goes back to.
		known.clear();
		expect(entriesOf((await meetPerson(ME, all, true)).logs)).toEqual([
			first.log,
			second.log,
			third
		]);
	});

	it('is still them before they have opened the app under the new ID', async () => {
		const { log } = await begin(TEO);
		await meetPerson(ME, served(TEO, [log]), true);
		const { logs, offered } = await meetPerson(ME, served(NOW, [log], TEO), true);
		expect(entriesOf(logs)).toEqual([log]);
		expect(offered).toEqual([]);
	});

	it('needs the signature of a device that is in the older log', async () => {
		const first = await beginOld(TEO);
		const [stranger, mallory] = await Promise.all([old.device(), beginOld('did:mallory')]);
		await meetPerson(ME, served(TEO, [first.log]), true);
		const from = await read(TEO, first.log);
		const genuine = await next(first.device, from);
		const elsewhere = await next(mallory.device, await read('did:mallory', mallory.log), TEO);
		const [{ body, signature }] = genuine.log;
		const forged: [string, Signed[]][] = [
			['by a stranger', (await next(stranger, from)).log],
			["in the owner's name", (await next({ ...stranger, id: first.device.id }, from)).log],
			['without the signature', [{ body, signature }]],
			[
				"with another entry's signature",
				[
					{
						...(await next(stranger, from)).log[0],
						follows_signature: genuine.log[0].follows_signature
					}
				]
			],
			["from somebody else's log", elsewhere.log],
			['by a reset', (await begin(TEO)).log]
		];
		for (const [how, log] of forged) {
			const { logs, offered } = await meetPerson(ME, served(TEO, [first.log, log]), true);
			expect(entriesOf(logs), how).toEqual([first.log]);
			expect(entriesOf(offered), how).toEqual([log]);
		}
	});

	it('is not believed from a device that was removed', async () => {
		const first = await begin(TEO);
		const lost = await createDevice();
		const one = await read(TEO, first.log);
		const added = [...first.log, await changeDevices(first.device, TEO, one, { add: lost })];
		const two = await read(TEO, added);
		const removed = [
			...added,
			await changeDevices(first.device, TEO, two, { remove: lost.id })
		];
		await meetPerson(ME, served(TEO, [removed]), true);
		// It names the log as it stood while it was in, or as it stands now.
		for (const from of [two, await read(TEO, removed)]) {
			const { log } = await next(lost, from);
			for (const before of [added, removed]) {
				const { logs, offered } = await meetPerson(ME, served(TEO, [before, log]), true);
				expect(entriesOf(logs)).toEqual([removed]);
				expect(entriesOf(offered)).toEqual([log]);
			}
		}
	});

	it('has to go on from where the older log ends', async () => {
		const first = await begin(TEO);
		const one = await read(TEO, first.log);
		const phone = await createDevice();
		const two = [...first.log, await changeDevices(first.device, TEO, one, { add: phone })];
		const early = await next(first.device, one);
		await meetPerson(ME, served(TEO, [two]), true);
		const { offered } = await meetPerson(ME, served(TEO, [two, early.log]), true);
		expect(entriesOf(offered)).toEqual([early.log]);
	});

	it('cannot be somebody the server only says is them', async () => {
		const MALLORY = 'did:mallory';
		const [teo, mallory] = await Promise.all([begin(TEO), begin(MALLORY)]);
		const lie = served(MALLORY, [mallory.log], TEO);
		await meetPerson(ME, served(TEO, [teo.log]), true);
		const swapped = await meetPerson(ME, lie, true);
		expect(entriesOf(swapped.logs)).toEqual([teo.log]);
		expect(entriesOf(swapped.offered)).toEqual([mallory.log]);

		// Knowing Mallory as Mallory makes no difference.
		known.clear();
		await meetPerson(ME, served(TEO, [teo.log]), true);
		await meetPerson(ME, served(MALLORY, [mallory.log]), true);
		for (const logs of [[mallory.log], [teo.log, mallory.log]]) {
			const { offered } = await meetPerson(ME, served(MALLORY, logs, TEO), true, TEO);
			expect(entriesOf(offered)).toEqual([mallory.log]);
		}
	});

	it('cannot turn someone we know into someone else we know', async () => {
		const MALLORY = 'did:mallory';
		const [teo, mallory] = await Promise.all([begin(TEO), begin(MALLORY)]);
		await meetPerson(ME, served(TEO, [teo.log]), true);
		await meetPerson(ME, served(MALLORY, [mallory.log]), true);
		const lie = served(TEO, [mallory.log], MALLORY);
		const { logs, offered } = await meetPerson(ME, lie, true, TEO);
		expect(entriesOf(logs)).toEqual([teo.log]);
		expect(entriesOf(offered)).toEqual([mallory.log]);
		expect(known.get(TEO)?.logs).toEqual([teo.log]);
	});

	it('is never one from before the new keys', async () => {
		const first = await beginOld(TEO);
		const second = await next(first.device, await read(TEO, first.log));
		await meetPerson(ME, served(TEO, [first.log, second.log]), true);
		const later = await beginOld(TEO);
		for (const logs of [[first.log], [first.log, second.log, later.log], [later.log], []]) {
			const person = await meetPerson(ME, served(TEO, logs), true);
			expect(entriesOf(person.logs)).toEqual([first.log, second.log]);
			expect(person.offered).toEqual([]);
		}
	});

	it('goes on for yourself too, on a device that was left out of it', async () => {
		const first = await beginOld(ME);
		known.set(ME, { did: ME, logs: [first.log] });
		const second = await next(first.device, await read(ME, first.log));
		const other = await createDevice();
		const { logs, offered } = await meetMyself(other.id, served(ME, [first.log, second.log]));
		expect(entriesOf(logs)).toEqual([first.log, second.log]);
		expect(offered).toEqual([]);
	});
});
