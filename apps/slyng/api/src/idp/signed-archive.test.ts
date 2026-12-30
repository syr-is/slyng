import {
	decodeMultibase,
	deriveDid,
	encodeMultibase,
	generateRootKeypair,
	initCryptoWasm,
	sign,
	verify
} from '@slyng/idp-crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import { rootKeyMultibase } from './root-key.service';
import { manifestPatches, signManifest, withPatches, type ExportFile } from './signed-archive';

/** A zip of stored files, the last of which is the manifest. */
function zip(files: [string, Buffer][]): { archive: Buffer; file: ExportFile } {
	const parts: Buffer[] = [];
	const central: Buffer[] = [];
	const offsets: { start: number; data: number }[] = [];
	const length = (list: Buffer[]) => list.reduce((n, b) => n + b.length, 0);
	for (const [name, data] of files) {
		const common = Buffer.alloc(26);
		common.writeUInt16LE(20, 0);
		common.writeUInt16LE(0x21, 8); // 1 January 1980
		common.writeUInt32LE(crc32(data), 10);
		common.writeUInt32LE(data.length, 14);
		common.writeUInt32LE(data.length, 18);
		common.writeUInt16LE(name.length, 22);
		const start = length(parts);
		offsets.push({ start, data: start + 30 + name.length });
		parts.push(Buffer.from('PK\x03\x04'), common, Buffer.from(name), data);
		const rest = Buffer.alloc(14);
		rest.writeUInt32LE(start, 10);
		central.push(Buffer.from('PK\x01\x02\x14\x00'), common, rest, Buffer.from(name));
	}
	const list = length(parts);
	const lastName = files[files.length - 1][0];
	const lastEntry = list + length(central) - 46 - lastName.length;
	const end = Buffer.alloc(18);
	end.writeUInt16LE(files.length, 4);
	end.writeUInt16LE(files.length, 6);
	end.writeUInt32LE(length(central), 8);
	end.writeUInt32LE(list, 12);
	const manifest = offsets[offsets.length - 1];
	return {
		archive: Buffer.concat([...parts, ...central, Buffer.from('PK\x05\x06'), end]),
		file: {
			manifest_start: manifest.start,
			manifest_data: manifest.data,
			manifest_len: files[files.length - 1][1].length,
			crc_offsets: [manifest.start + 14, lastEntry + 16],
			signed: true
		}
	};
}

async function* inChunks(bytes: Buffer, size: number) {
	for (let at = 0; at < bytes.length; at += size) yield bytes.subarray(at, at + size);
}

describe('signing an export', () => {
	let keys: Awaited<ReturnType<typeof generateRootKeypair>>;
	let did: string;
	let unsigned: Buffer;

	beforeAll(async () => {
		await initCryptoWasm();
		keys = await generateRootKeypair();
		did = deriveDid(keys.publicKey);
		const counts = { posts: 1, stories: 0, emojis: 0, gifs: 0, uploads: 0 };
		const manifest = {
			format_version: 2,
			did,
			created_at: '2026-12-30T10:00:00.000Z',
			rotation_seq: 0,
			counts: { ...counts, comments: 0, reactions: 0, follows: 0, registries: 0, assets: 0 },
			files: { 'records/posts.json': 'ab'.repeat(32), 'assets/uploads/é "x".png': 'cd'.repeat(32) }
		};
		unsigned = Buffer.from(JSON.stringify(manifest).padEnd(3000));
	});

	const signIt = (text = unsigned, who = did) =>
		signManifest(text, who, async (payload) => ({
			signing_key: rootKeyMultibase(keys.publicKey),
			signature: encodeMultibase(await sign(payload, keys.privateKey))
		}));

	it('fills the space it was given, with a signature that verifies', async () => {
		const signed = await signIt();
		expect(signed.length).toBe(unsigned.length);
		const { signature, ...rest } = JSON.parse(signed.toString());
		expect(JSON.parse(signature.signed_payload_json)).toEqual(rest);
		expect(rest).toEqual(JSON.parse(unsigned.toString()));
		const bytes = decodeMultibase(signature.signature);
		expect(await verify(signature.signed_payload_json, bytes, keys.publicKey)).toBe(true);
	});

	it("doesn't sign somebody else's manifest, or one that won't fit", async () => {
		await expect(signIt(unsigned, 'did:syr:other')).rejects.toThrow('waiting for this signature');
		const tight = Buffer.from(unsigned.toString().trimEnd());
		await expect(signIt(tight)).rejects.toThrow('no room');
	});

	it.each([1, 7, 1000, 1 << 20])(
		'leaves a sound archive, read %i bytes at a time',
		async (size) => {
			const posts = Buffer.from('[{"local_id":"1"}]');
			const { archive, file } = zip([
				['records/posts.json', posts],
				['manifest.json', unsigned]
			]);
			const manifest = await signIt();
			const patches = manifestPatches(file, manifest);
			const out: Buffer[] = [];
			for await (const chunk of withPatches(inChunks(archive, size), patches)) out.push(chunk);

			const whole = Buffer.concat(out);
			expect(whole.length).toBe(archive.length);
			expect(whole.subarray(0, file.manifest_start)).toEqual(
				archive.subarray(0, file.manifest_start)
			);
			const folder = mkdtempSync(join(tmpdir(), 'slyng-export-'));
			try {
				const path = join(folder, 'account.zip');
				writeFileSync(path, whole);
				expect(execFileSync('unzip', ['-t', path], { encoding: 'utf8' })).toContain('No errors');
				expect(execFileSync('unzip', ['-p', path, 'manifest.json'])).toEqual(manifest);
				expect(execFileSync('unzip', ['-p', path, 'records/posts.json'])).toEqual(posts);
			} finally {
				rmSync(folder, { recursive: true });
			}
			for (const at of file.crc_offsets) expect(whole.readUInt32LE(at)).toBe(crc32(manifest));
		}
	);
});
