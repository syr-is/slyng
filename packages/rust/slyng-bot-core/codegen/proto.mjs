// Writes src/proto.rs from packages/proto/bot.proto: every call, and the fields of whatever is
// signed. The core reads requests as they are sent, so that it signs what the site will read.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '../../../..');

export function botProto() {
	const source = readFileSync(join(root, 'packages/ts/bot/src/bot-proto.ts'), 'utf8');
	const json = JSON.parse(source.slice(source.indexOf('{'), source.lastIndexOf('}') + 1));
	const { Bot, ...messages } = json.nested.slyng.nested.bot.nested.v1.nested;
	return { methods: Bot.methods, messages };
}

/** `signable`: the calls in `SPECS` of src/ops.rs. */
export function protoRs(signable) {
	const { methods, messages } = botProto();
	const kinds = { string: 'Text', bool: 'Flag', uint32: 'Count', uint64: 'Count' };
	const used = [];
	const visit = (name) => {
		if (used.includes(name)) return;
		used.push(name);
		for (const { type, keyType } of Object.values(messages[name].fields ?? {})) {
			if (keyType || (!kinds[type] && !messages[type])) {
				throw new Error(`src/wire.rs can't read a ${type} in ${name} yet`);
			}
			if (messages[type]) visit(type);
		}
	};
	for (const name of signable) {
		if (!methods[name]) throw new Error(`${name} is not in bot.proto`);
		visit(methods[name].requestType);
	}
	const out = [
		'// Made from packages/proto/bot.proto by codegen/proto.mjs.',
		'use crate::wire::{Field, Kind::*, Message};',
		'',
		'/// Each call with what it takes and gives.',
		'pub const CALLS: &[(&str, &str, &str)] = &['
	];
	for (const [name, { requestType, responseType, requestStream }] of Object.entries(methods)) {
		if (!requestStream) out.push(`("${name}", "${requestType}", "${responseType}"),`);
	}
	out.push('];', '', 'pub const MESSAGES: &[(&str, Message)] = &[');
	for (const name of used) {
		out.push(`("${name}", &[`);
		for (const [field, { id, type, rule }] of Object.entries(messages[name].fields ?? {})) {
			const kind = kinds[type] ?? `Nested(${used.indexOf(type)})`;
			out.push(
				`Field { number: ${id}, name: "${field}", kind: ${kind}, many: ${rule === 'repeated'} },`
			);
		}
		out.push(']),');
	}
	out.push('];', '');
	return out.join('\n');
}
