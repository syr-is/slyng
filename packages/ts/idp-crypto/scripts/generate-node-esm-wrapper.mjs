#!/usr/bin/env node
/**
 * Generates an ESM wrapper for the CJS Node WASM build.
 * The wrapper uses createRequire to load the CJS and re-exports all functions,
 * allowing Vite SSR (ESM) to use the Node build without "exports is not defined".
 */

import { rmSync, writeFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkgRoot = join(__dirname, "..");
const outPath = join(pkgRoot, "dist/wasm/node/slyng_idp_crypto_esm.mjs");

const EXPORTS = [
  "build_did_document_wasm",
  "canonicalize_wasm",
  "constant_time_equal_wasm",
  "create_aegis_bundle_wasm",
  "create_genesis_wasm",
  "create_moved_wasm",
  "create_root_rotation_wasm",
  "create_rotation_statement_wasm",
  "current_root_wasm",
  "create_sigil_wasm",
  "decode_multibase_wasm",
  "decode_private_key_wasm",
  "decode_public_key_wasm",
  "decrypt_aegis_bundle_wasm",
  "decrypt_sigil_wasm",
  "derive_did_wasm",
  "did_from_genesis_wasm",
  "ed25519_multicodec_prefix_wasm",
  "ed25519_priv_multicodec_prefix_wasm",
  "encode_multibase_wasm",
  "encode_private_key_wasm",
  "generate_device_keypair_wasm",
  "generate_root_keypair_wasm",
  "genesis_key_from_did_wasm",
  "genesis_root_multibase_wasm",
  "is_hash_did_wasm",
  "is_valid_syr_did_wasm",
  "parse_did_wasm",
  "sign_root_wasm",
  "sign_wasm",
  "verify_by_root_wasm",
  "verify_moved_wasm",
  "verify_rotation_chain_wasm",
  "verify_wasm",
];

const lines = [
  'import { createRequire } from "module";',
  "const require = createRequire(import.meta.url);",
  'const mod = require("./slyng_idp_crypto.js");',
  "",
  ...EXPORTS.map((name) => `export const ${name} = mod.${name};`),
  "",
];

writeFileSync(outPath, lines.join("\n"), "utf8");
console.log("Generated:", outPath);

// Stamp module-type markers so Node and TypeScript interpret each build
// correctly regardless of the package root's "type": the web build is ESM
// (has a real `export default __wbg_init`), the node build is CJS.
// Without the web marker, tsc/tsup-dts treat the web .js as CJS and
// synthesize `default` as the module namespace, which breaks
// `typeof mod.default === "function"` typing in wasm-adapter.ts.
writeFileSync(
  join(pkgRoot, "dist/wasm/web/package.json"),
  JSON.stringify({ type: "module" }, null, 2) + "\n",
  "utf8",
);
writeFileSync(
  join(pkgRoot, "dist/wasm/node/package.json"),
  JSON.stringify({ type: "commonjs" }, null, 2) + "\n",
  "utf8",
);

// wasm-pack drops a `.gitignore` containing `*` into every --out-dir, even
// with --no-pack. npm-packlist honours .gitignore files nested inside a
// directory that `files` included, so those two lines silently strip
// dist/wasm/** back out of the tarball: `pnpm pack` and, more importantly,
// the `pnpm deploy` in docker/prod/slyng-api.dockerfile ship a dist/index.js
// whose ./wasm subpath export points at a file that was never packed, and the
// API dies at boot on ERR_MODULE_NOT_FOUND. dist/ is already ignored by the
// root .gitignore, so nothing wants these.
for (const target of ["node", "web"]) {
  rmSync(join(pkgRoot, `dist/wasm/${target}/.gitignore`), { force: true });
}
