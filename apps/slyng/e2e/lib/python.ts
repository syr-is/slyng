import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { BOT_PORT } from './env';
import type { Person } from './people';

const at = (path: string) => fileURLToPath(new URL(`../../../../${path}`, import.meta.url));
export const python = at('packages/py/slyng-bot/.venv/bin/python');

const running: ChildProcess[] = [];
export const stopPython = () => running.splice(0).forEach((child) => child.kill());

/** Without it there is nothing to test, except where everything is meant to be there. */
export const isMissing = () => !existsSync(python) && !process.env.CI;

/** Built for each system, so it isn't there just because the library is. */
export function hasCalls(): boolean {
	try {
		execFileSync(python, ['-c', 'import slyng_bot_media'], { stdio: 'ignore' });
		return true;
	} catch {
		return false;
	}
}

/** Makes the bot account, adds it and starts the program. */
export async function startPython(
	owner: Person,
	server: string,
	script: string,
	name: string,
	env: Record<string, string> = {}
) {
	const username = `python_${crypto.randomUUID().slice(0, 8)}`;
	const { bot, token } = await owner.ok('POST', '/bots', { username, display_name: name });
	await owner.ok('POST', `/servers/${server}/bots`, { did: bot.did });
	const child = spawn(python, [at(script)], {
		// The example keeps its grants in the folder it runs in.
		cwd: test.info().outputPath(),
		env: { ...process.env, SLYNG_URL: `http://localhost:${BOT_PORT}`, SLYNG_TOKEN: token, ...env }
	});
	running.push(child);
	const said = {
		text: '',
		pid: child.pid!,
		tell: (line: string) => void child.stdin.write(`${line}\n`)
	};
	for (const from of [child.stdout, child.stderr]) {
		from.setEncoding('utf8').on('data', (text: string) => (said.text += text));
	}
	await expect.poll(() => said.text, { timeout: 20_000 }).toContain('ready');
	return said;
}
