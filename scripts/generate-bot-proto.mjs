// Turns packages/proto/bot.proto into JSON for the API and @slyng/bot, so that
// neither has to ship or parse the file. Run it after changing the .proto; with
// `--check` it only says whether that was forgotten.
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const root = join(import.meta.dirname, '..');
const api = createRequire(join(root, 'apps/slyng/api/package.json'));
const protobuf = createRequire(api.resolve('@grpc/proto-loader'))('protobufjs');

const source = readFileSync(join(root, 'packages/proto/bot.proto'), 'utf8');
const json = protobuf.parse(source, { keepCase: true }).root.toJSON();
const text = `// Made from packages/proto/bot.proto by scripts/generate-bot-proto.mjs.
export const BOT_PROTO = ${JSON.stringify(json)};
`;

let stale = false;
for (const path of ['apps/slyng/api/src/bot-api/bot-proto.ts', 'packages/ts/bot/src/bot-proto.ts']) {
	const file = join(root, path);
	if (existsSync(file) && readFileSync(file, 'utf8') === text) continue;
	stale = true;
	if (process.argv.includes('--check')) continue;
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, text);
}
if (stale && process.argv.includes('--check')) {
	console.error('Run: node scripts/generate-bot-proto.mjs');
	process.exit(1);
}
