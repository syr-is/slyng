import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect } from '@playwright/test';
import type { Transfer, TransferOverview } from '@slyng/types';
import type { Person } from './people';

/** Start an export and wait until the worker is done with it. */
export async function makeExport(who: Person): Promise<Transfer> {
	await who.ok('POST', '/identity/export');
	return readyExport(who);
}

export async function readyExport(who: Person): Promise<Transfer> {
	let latest: Transfer | null = null;
	await expect
		.poll(
			async () => {
				latest = (await who.ok<TransferOverview>('GET', '/identity/transfers')).export;
				return latest?.status;
			},
			{ timeout: 40_000 }
		)
		.toBe('ready');
	return latest!;
}

/** Save the finished export to `file`, as the browser would. */
export async function saveExport(who: Person, file: string): Promise<void> {
	const { url } = await who.ok('POST', '/identity/export/download', { password: who.password });
	const res = await fetch(url);
	expect(res.status).toBe(200);
	const bytes = Buffer.from(await res.arrayBuffer());
	expect(res.headers.get('content-length')).toBe(String(bytes.length));
	writeFileSync(file, bytes);
}

/** Read an archive with Info-ZIP, which knows nothing of how we write them. */
export function openZip(file: string) {
	const run = (...args: string[]) => execFileSync('unzip', args, { maxBuffer: 64 * 1024 * 1024 });
	run('-tq', file);
	const bytes = (name: string) => run('-p', file, name);
	return {
		names: run('-Z1', file).toString().trim().split('\n'),
		bytes,
		json: (name: string) => JSON.parse(bytes(name).toString())
	};
}

/** Put different contents in place of one file of an archive. */
export function replaceInZip(file: string, name: string, contents: string): void {
	const dir = `${file}-changed`;
	mkdirSync(join(dir, dirname(name)), { recursive: true });
	writeFileSync(join(dir, name), contents);
	execFileSync('zip', ['-q', file, name], { cwd: dir });
}
