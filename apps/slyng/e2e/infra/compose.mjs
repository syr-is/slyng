// Runs docker compose with the ports that belong to E2E_SHIFT. See lib/env.ts.
import { spawnSync } from 'node:child_process';

const shift = Number(process.env.E2E_SHIFT ?? 0) * 100;
const { status } = spawnSync(
	'docker',
	['compose', '-f', 'infra/compose.yml', ...process.argv.slice(2)],
	{
		stdio: 'inherit',
		env: {
			...process.env,
			E2E_DB_PORT: String(8120 + shift),
			E2E_S3_PORT: String(8353 + shift),
			E2E_CALL_PORT: String(7890 + shift),
			E2E_UDP_PORT: String(7892 + shift)
		}
	}
);
process.exit(status ?? 1);
