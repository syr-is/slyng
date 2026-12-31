// Turns src/bot-proto.ts into the types in src/wire.ts. Run it after
// scripts/generate-bot-proto.mjs; with `--check` it only says whether that was
// forgotten.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { format, resolveConfig } from 'prettier';

const src = join(import.meta.dirname, '../src');
const source = readFileSync(join(src, 'bot-proto.ts'), 'utf8');
const json = JSON.parse(source.slice(source.indexOf('{'), source.lastIndexOf('}') + 1));
const { Bot, ...messages } = json.nested.slyng.nested.bot.nested.v1.nested;

const camel = (name) => name.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase());
const scalars = { string: 'string', bool: 'boolean' };
const typeOf = (type) => scalars[type] ?? (messages[type] ? type : 'number');

const out = ['// Made from src/bot-proto.ts by scripts/generate-types.mjs.'];
for (const [name, { fields, oneofs = {} }] of Object.entries(messages)) {
	const inChoice = new Set(Object.values(oneofs).flatMap(({ oneof }) => oneof));
	out.push(`export interface ${name} {`);
	for (const [key, { rule, type, keyType }] of Object.entries(fields)) {
		const optional = inChoice.has(key);
		const one = typeOf(type);
		const full = keyType ? `Record<string, ${one}>` : rule === 'repeated' ? `${one}[]` : one;
		// A message that isn't there arrives as null.
		const missing = !optional && !rule && !keyType && messages[type] ? ' | null' : '';
		out.push(`\t${camel(key)}${optional ? '?' : ''}: ${full}${missing};`);
	}
	out.push('}');
}
out.push('export interface Methods {');
for (const [name, { requestType, responseType, requestStream }] of Object.entries(Bot.methods)) {
	if (!requestStream) out.push(`\t${name}: [${requestType}, ${responseType}];`);
}
out.push('}', '');

const file = join(src, 'wire.ts');
const text = await format(out.join('\n'), { ...(await resolveConfig(file)), filepath: file });
if (process.argv.includes('--check')) {
	if (readFileSync(file, 'utf8') !== text) {
		console.error('Run: pnpm --filter @slyng/bot gen');
		process.exit(1);
	}
} else writeFileSync(file, text);
