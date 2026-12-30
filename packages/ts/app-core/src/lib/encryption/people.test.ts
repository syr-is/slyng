import { type Signed } from '@slyng/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { KnownPerson } from './key-store';
import { changeDevices, createDevice, type Device } from './message-keys';
import { acceptPerson, meetMyself, meetPerson } from './people';

const { known } = vi.hoisted(() => ({ known: new Map<string, KnownPerson>() }));
vi.mock('./key-store', () => ({
	loadPerson: async (_me: string, did: string) => known.get(did),
	savePerson: async (_me: string, person: KnownPerson) => void known.set(person.did, person)
}));

const ME = 'did:maren';
const TEO = 'did:teo';

async function begin(did: string): Promise<{ device: Device; log: Signed[] }> {
	const device = await createDevice();
	return { device, log: [await changeDevices(device, did, null, { add: device })] };
}

beforeEach(() => known.clear());

describe('someone else', () => {
	it('is the log the code is made from, not one slipped in before it', async () => {
		const [fake, real] = await Promise.all([begin(TEO), begin(TEO)]);
		const served = [fake.log, real.log];
		for (const hold of [false, true]) {
			const { logs, offered } = await meetPerson(ME, TEO, served, hold);
			expect(logs.map((l) => l.entries)).toEqual([real.log]);
			expect(offered).toEqual([]);
		}
		expect(known.get(TEO)?.logs).toEqual([real.log]);
		const again = await meetPerson(ME, TEO, served, true);
		expect(again.logs.map((l) => l.entries)).toEqual([real.log]);
	});

	it('keeps the earlier log after an accepted reset, and no other', async () => {
		const [first, fake, second] = await Promise.all([begin(TEO), begin(TEO), begin(TEO)]);
		await meetPerson(ME, TEO, [first.log], true);
		const served = [first.log, fake.log, second.log];
		const changed = await meetPerson(ME, TEO, served, true);
		expect(changed.logs.map((l) => l.entries)).toEqual([first.log]);
		expect(changed.offered).toHaveLength(2);
		await acceptPerson(ME, changed);
		const after = await meetPerson(ME, TEO, served, true);
		expect(after.logs.map((l) => l.entries)).toEqual([first.log, second.log]);
		expect(after.offered).toEqual([]);
	});
});

describe('yourself', () => {
	it('is believed when this device began the log, whichever tab sent it', async () => {
		const { device, log } = await begin(ME);
		const { logs, offered } = await meetMyself(ME, device.id, [log]);
		expect(logs.map((l) => l.entries)).toEqual([log]);
		expect(offered).toEqual([]);
	});

	it('has to be confirmed when another device began it', async () => {
		const [mine, other] = await Promise.all([begin(ME), begin(ME)]);
		const { logs, offered } = await meetMyself(ME, mine.device.id, [mine.log, other.log]);
		expect(logs).toEqual([]);
		expect(offered.at(-1)?.entries).toEqual(other.log);
		expect(known.size).toBe(0);
	});
});
