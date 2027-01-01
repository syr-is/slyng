// Rebuilds the core and everything that is made from it:
//   1. src/proto.rs from bot.proto,
//   2. the WebAssembly component, with cargo and jco,
//   3. packages/ts/bot/src/core: the component for JavaScript (jco transpile) and the tables,
//   4. packages/py/slyng-bot/slyng: the component itself, the tables, the protobuf messages and a
//      typed method for every call.
//
//   pnpm --filter @slyng/bot core:build
//   pnpm --filter @slyng/bot core:check    says whether that was forgotten, and changes nothing
//
// Needs cargo with the target wasm32-unknown-unknown, and Python with grpcio-tools. Python is the
// one in packages/py/slyng-bot/.venv, or `SLYNG_PYTHON`.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { brotliCompressSync } from 'node:zlib';
import { protoRs } from './proto.mjs';
import { eventsPy, methodsPy, tablesPy, tablesTs } from './tables.mjs';

const crate = join(import.meta.dirname, '..');
const rust = join(crate, '..');
const root = join(rust, '../..');
const ts = join(root, 'packages/ts/bot');
const py = join(root, 'packages/py/slyng-bot');
const check = process.argv.includes('--check');
const venv = join(py, '.venv/bin/python');
const python = process.env.SLYNG_PYTHON ?? (existsSync(venv) ? venv : 'python3');
const wasmFile = join(py, 'slyng/_wasm/slyng_bot_core.wasm');
const builtFrom = join(crate, 'built-from.json');

const run = (command, args, options = {}) =>
	execFileSync(command, args, { cwd: rust, stdio: ['pipe', 'pipe', 'inherit'], ...options });
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** Like build.rs: Cargo.toml, src and wit, by name. */
function sourceHash() {
	const files = ['Cargo.toml'];
	const walk = (dir) => {
		for (const name of readdirSync(join(crate, dir))) {
			const path = `${dir}/${name}`;
			if (statSync(join(crate, path)).isDirectory()) walk(path);
			else files.push(path);
		}
	};
	walk('src');
	walk('wit');
	const hash = createHash('sha256');
	for (const name of files.sort()) {
		hash.update(`${name}\0`).update(readFileSync(join(crate, name))).update('\0');
	}
	return hash.digest('hex');
}

const stale = [];
function write(file, content) {
	const bytes = Buffer.from(content);
	if (existsSync(file) && readFileSync(file).equals(bytes)) return;
	if (check) return void stale.push(relative(root, file));
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, bytes);
}
const prettier = (file, text) =>
	run(join(ts, 'node_modules/.bin/prettier'), ['--stdin-filepath', file], { cwd: ts, input: text });

const ops = readFileSync(join(crate, 'src/ops.rs'), 'utf8');
const signable = [...ops.matchAll(/^\s*spec\(\s*"(\w+)"/gm)].map(([, name]) => name);
const proto = run('rustfmt', ['--edition', '2021'], { input: protoRs(signable) });
write(join(crate, 'src/proto.rs'), proto);

const tmp = mkdtempSync(join(tmpdir(), 'slyng-bot-core-'));
try {
	const hash = sourceHash();
	if (!check) {
		const target = ['--target', 'wasm32-unknown-unknown', '--profile', 'bot-core'];
		run('cargo', ['build', '-p', 'slyng-bot-core', '--lib', ...target]);
		const out = process.env.CARGO_TARGET_DIR ?? join(rust, 'target');
		const module = join(out, 'wasm32-unknown-unknown/bot-core/slyng_bot_core.wasm');
		// Only these parts of jco. All of it would bring another TypeScript into the workspace.
		const jco = (path) => import(createRequire(join(ts, 'package.json')).resolve(path));
		const { componentNew } = await jco('@bytecodealliance/jco-transpile/wasm-tools');
		const { transpileBytes, writeFiles } = await jco('@bytecodealliance/jco-transpile');
		const component = await componentNew(readFileSync(module));
		const dir = join(tmp, 'js');
		const { files } = await transpileBytes(component, {
			name: 'core',
			outDir: dir,
			instantiation: 'sync',
			noComponentErrorWrapping: true,
			validLiftingOptimization: true,
			nodejsCompat: false,
			minify: true,
			separateInterfaceTypes: false,
			nominalResources: false,
			asyncImportsMayReturnSync: false,
			typedErrorClasses: false
		});
		await writeFiles(files, false);
		const js = join(ts, 'src/core');
		rmSync(js, { recursive: true, force: true });
		const made = '// Made from packages/rust/slyng-bot-core by codegen/build.mjs.\n';
		const modules = {};
		for (const name of readdirSync(dir)) {
			const file = join(dir, name);
			if (name.endsWith('.wasm')) {
				modules[name] = brotliCompressSync(readFileSync(file)).toString('base64');
			} else if (!statSync(file).isDirectory()) {
				write(join(js, name), made + readFileSync(file, 'utf8'));
			}
		}
		for (const name of readdirSync(join(dir, 'interfaces'))) {
			write(join(js, 'interfaces', name), made + readFileSync(join(dir, 'interfaces', name), 'utf8'));
		}
		// In the code, so that it survives whatever somebody bundles their bot with.
		write(
			join(js, 'modules.ts'),
			`${made}/** The WebAssembly, packed with brotli. */\nexport const MODULES: Record<string, string> = ${JSON.stringify(modules, null, '\t')};\n`
		);
		write(wasmFile, component);
		const shipped = { source: hash, component: sha(component), js: hashOf(js) };
		write(builtFrom, `${JSON.stringify(shipped, null, '\t')}\n`);
	} else {
		const shipped = existsSync(builtFrom) ? JSON.parse(readFileSync(builtFrom, 'utf8')) : {};
		if (shipped.source !== hash) stale.push('the component, as packages/rust/slyng-bot-core changed');
		if (!existsSync(wasmFile) || shipped.component !== sha(readFileSync(wasmFile))) {
			stale.push(relative(root, wasmFile));
		}
		if (shipped.js !== hashOf(join(ts, 'src/core'))) stale.push('packages/ts/bot/src/core');
	}

	const tables = JSON.parse(run('cargo', ['run', '-q', '-p', 'slyng-bot-core', '--bin', 'tables']));
	const tablesFile = join(ts, 'src/tables.ts');
	write(tablesFile, prettier(tablesFile, tablesTs(tables)));
	write(join(py, 'slyng/_tables.py'), tablesPy(tables));
	write(join(py, 'slyng/_methods.py'), methodsPy(tables));
	write(join(py, 'slyng/_events.py'), eventsPy(tables));

	// The path inside is the name under which Python registers the messages.
	const protoc = ['-m', 'grpc_tools.protoc', `-Islyng/_proto=${join(root, 'packages/proto')}`];
	run(python, [...protoc, `--python_out=${tmp}`, `--pyi_out=${tmp}`, 'slyng/_proto/bot.proto']);
	for (const name of ['bot_pb2.py', 'bot_pb2.pyi']) {
		const text = readFileSync(join(tmp, 'slyng/_proto', name), 'utf8');
		write(join(py, 'slyng/_proto', name), name.endsWith('.pyi') ? strict(text) : text);
	}
} finally {
	rmSync(tmp, { recursive: true, force: true });
}

/** protoc leaves out that a flag can be left out, and what its mappings are made of. */
function strict(types) {
	return types
		.replace(/_Mapping\]/g, '_Mapping[str, object]]')
		.replace(/\*\*kwargs\)/g, '**kwargs: object)')
		.replace(/(\w+: )bool = \.\.\./g, '$1_Optional[bool] = ...')
		.replace(/^from typing import (.*)$/m, (line, names) =>
			names.includes('_Optional') ? line : `${line}, Optional as _Optional`
		);
}

function hashOf(dir) {
	if (!existsSync(dir)) return null;
	const names = readdirSync(dir, { recursive: true }).map(String).sort();
	const files = names.filter((name) => statSync(join(dir, name)).isFile());
	return sha(files.map((name) => `${name}\0${sha(readFileSync(join(dir, name)))}\n`).join(''));
}

if (stale.length) {
	console.error(`Run: pnpm --filter @slyng/bot core:build\nOut of date:\n  ${stale.join('\n  ')}`);
	process.exit(1);
}
