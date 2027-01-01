/**
 * The cases in packages/rust/slyng-bot-core/conformance. The crate and the library for Python run
 * the same ones.
 */
import { ABILITIES, CALLS, GRANT_ERRORS, TARGET_FIELDS } from '@slyng/key-trees';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { commandToWire, embedToWire, formToWire, rowToWire } from '../src/builders';
import { core } from '../src/core';
import { CommandOptions, Permissions, type Client, type PermissionName } from '../src/index';
import type { Request } from '../src/rpc';
import type { ServerFrame } from '../src/wire';
import { canonicalCases, signingCases, statementCases } from './conformance/signing-cases';
import { cleanUp, connected, type FakeServer } from './fake-server';

const dir = join(import.meta.dirname, '../../../rust/slyng-bot-core');
const load = <T>(name: string) =>
	JSON.parse(readFileSync(join(dir, 'conformance', `${name}.json`), 'utf8')) as T[];

interface Case {
	name: string;
	call: string;
	args: unknown[];
	gives: unknown;
}

/** Bytes are written as `{ hex }`, and what isn't there as null. */
function given(value: unknown): unknown {
	if (value === null) return undefined;
	if (Array.isArray(value)) return value.map(given);
	if (typeof value !== 'object') return value;
	if ('hex' in value) return Buffer.from(value.hex as string, 'hex');
	return Object.fromEntries(Object.entries(value).map(([name, one]) => [name, given(one)]));
}
type Run = (...args: unknown[]) => unknown;
function outcome(run: () => unknown): unknown {
	try {
		return run();
	} catch (error) {
		if (error instanceof Error) throw error;
		return { throws: error };
	}
}

describe('the core', () => {
	const cases = ['rules', 'signing', 'statements'].flatMap((name) => load<Case>(name));
	it.each(cases.map((one) => [one.name, one] as const))('%s', (_, { call, args, gives }) => {
		const [part, name] = call.split('.');
		const functions = (core() as unknown as Record<string, Record<string, Run>>)[part];
		expect(outcome(() => functions[name](...args.map(given)))).toEqual(given(gives));
	});

	const sessions = load<{ name: string; timing: never; steps: Omit<Case, 'name'>[] }>('sessions');
	it.each(sessions.map((one) => [one.name, one] as const))('%s', (_, { timing, steps }) => {
		const session = new (core().live.Session)(timing) as unknown as Record<string, Run>;
		for (const { call, args, gives } of steps) {
			expect(session[call](...args.map(given)), call).toEqual(given(gives));
		}
	});

	// Run vitest with -u to write them again.
	it('signs what @slyng/key-trees signs', async () => {
		const text = (cases: object[]) => `${JSON.stringify(cases, null, '\t')}\n`;
		const file = (name: string) => join(dir, 'conformance', `${name}.json`);
		await expect(text(await signingCases())).toMatchFileSnapshot(file('signing'));
		await expect(text(canonicalCases())).toMatchFileSnapshot(file('canonical'));
		await expect(text(await statementCases())).toMatchFileSnapshot(file('statements'));
	});
	it('has the same tables as @slyng/key-trees', () => {
		const source = (name: string) => readFileSync(join(dir, 'src', `${name}.rs`), 'utf8');
		const pairs = (name: string, constant: string) => {
			const table = source(name).split(`pub const ${constant}: `)[1].split('\n];')[0];
			return [...table.matchAll(/\(\s*"([^"]+)",\s*"?([^")]+?)"?,?\s*\)/g)].map((m) =>
				m.slice(1, 3)
			);
		};
		expect(pairs('abilities', 'ABILITIES')).toEqual(
			Object.entries(ABILITIES).map(([id, text]) => [id, String('inServers' in text)])
		);
		expect(pairs('errors', 'GRANT_ERRORS')).toEqual(
			Object.entries(GRANT_ERRORS).map(([id, { message }]) => [id, message])
		);
		expect(pairs('ops', 'TARGETS')).toEqual(Object.entries(TARGET_FIELDS));
		const signed = load<Case>('signing').filter(({ call }) => call === 'signing.signCall');
		expect([...new Set(signed.map(({ args }) => args[0]))]).toEqual(Object.keys(CALLS));
	});
});

const isEmpty = (value: unknown) =>
	value === undefined ||
	value === null ||
	value === false ||
	(Array.isArray(value) && !value.length);
/** What isn't in `wanted` has to be empty. */
function fits(found: unknown, wanted: unknown): void {
	if (typeof wanted !== 'object' || wanted === null) return expect(found).toEqual(wanted);
	const members = found as Record<string, unknown>;
	for (const [name, one] of Object.entries(members)) {
		if (name in wanted) fits(one, (wanted as Record<string, unknown>)[name]);
		else expect(isEmpty(one), `${name}: ${JSON.stringify(one)}`).toBe(true);
	}
	expect(Object.keys(members)).toEqual(expect.arrayContaining(Object.keys(wanted)));
}

describe('builders', () => {
	const make = { Command: commandToWire, Embed: embedToWire, Row: rowToWire, Form: formToWire };
	const cases = load<{ name: string; what: keyof typeof make; data: never; wire: object }>(
		'builders'
	);
	it.each(cases.map((one) => [one.name, one] as const))('%s', (_, { what, data, wire }) => {
		fits(make[what](data), wire);
	});
});

it('permissions', () => {
	const set = (bits: unknown) => new Permissions(BigInt(bits as string));
	const calls: Record<string, (...args: never[]) => unknown> = {
		bits: (names: PermissionName[]) => new Permissions(...names).toString(),
		has: (bits: string, names: PermissionName[]) => set(bits).has(...names),
		any: (bits: string, names: PermissionName[]) => set(bits).any(...names),
		names: (bits: string) => set(bits).toArray()
	};
	for (const { call, args, gives } of load<Case>('permissions')) {
		expect(calls[call](...(args as never[])), `${call} ${args}`).toEqual(gives);
	}
});

/** `message.reactions.0.count`, from what a listener got. */
function at(value: unknown, path: string): unknown {
	let found = value;
	for (const name of path.split('.')) {
		if (found === null || found === undefined) return null;
		if (found instanceof CommandOptions) {
			found = name === 'subcommand' ? found.getSubcommand(false) : found.get(name);
		} else if (found instanceof Map) found = found.get(name);
		else found = (found as Record<string, unknown>)[name];
	}
	return found instanceof Date ? found.toISOString() : (found ?? null);
}

describe('events', () => {
	let fake: FakeServer;
	let client: Client;
	beforeAll(async () => ({ fake, client } = await connected()));
	afterAll(cleanUp);

	type Expected = { event: string; args: (Record<string, unknown> | null)[] };
	const cases = load<{ name: string; frame: Request<ServerFrame>; expect: Expected[] }>('events');
	it.each(cases.map((one) => [one.name, one] as const))('%s', async (_, one) => {
		const text = JSON.stringify(one.frame).replace('"now"', JSON.stringify(new Date()));
		const all = one.expect.map(
			({ event }) =>
				new Promise<unknown[]>((resolve) =>
					client.once(event as 'ready', (...args) => resolve(args))
				)
		);
		fake.send(JSON.parse(text) as Request<ServerFrame>);
		for (const [i, { args }] of one.expect.entries()) {
			const got = await all[i];
			expect(got).toHaveLength(args.length);
			for (const [j, wanted] of args.entries()) {
				if (wanted === null) expect(got[j]).toBeNull();
				for (const [path, value] of Object.entries(wanted ?? {})) {
					expect(at(got[j], path), path).toEqual(value);
				}
			}
		}
	});
});
