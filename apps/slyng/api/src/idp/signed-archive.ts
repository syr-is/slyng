import { canonicalize } from '@slyng/idp-crypto';
import { IdentityExportManifestSchema, type IdentityExportSignature } from '@slyng/types';
import { crc32 } from 'node:zlib';

/** Where the worker left room in an export for a signed manifest, in bytes from the start. */
export interface ExportFile {
	manifest_start: number;
	manifest_data: number;
	manifest_len: number;
	/** Its checksum, in the entry itself and in the list at the end of the archive. */
	crc_offsets: [number, number];
	signed: boolean;
}

export interface Patch {
	at: number;
	bytes: Buffer;
}

/** The manifest with its signature, in exactly the space it had without. */
export async function signManifest(
	unsigned: Buffer,
	did: string,
	sign: (payload: string) => Promise<Pick<IdentityExportSignature, 'signature' | 'signing_key'>>
): Promise<Buffer> {
	const manifest = IdentityExportManifestSchema.parse(JSON.parse(unsigned.toString('utf8')));
	if (manifest.did !== did || manifest.signature || manifest.unsigned) {
		throw new Error('not a manifest waiting for this signature');
	}
	const payload = canonicalize(manifest);
	const text = Buffer.from(
		JSON.stringify({
			...manifest,
			signature: { signed_payload_json: payload, ...(await sign(payload)) }
		})
	);
	if (text.length > unsigned.length) throw new Error('no room for the signature');
	return Buffer.concat([text, Buffer.alloc(unsigned.length - text.length, ' ')]);
}

export function manifestPatches(file: ExportFile, manifest: Buffer): Patch[] {
	if (manifest.length !== file.manifest_len) throw new Error('the manifest has the wrong length');
	const crc = Buffer.alloc(4);
	crc.writeUInt32LE(crc32(manifest));
	return [
		{ at: file.manifest_data, bytes: manifest },
		...file.crc_offsets.map((at) => ({ at, bytes: crc }))
	];
}

/** The same bytes with some replaced on the way through. */
export async function* withPatches(
	source: AsyncIterable<Buffer>,
	patches: Patch[]
): AsyncGenerator<Buffer> {
	let start = 0;
	for await (const chunk of source) {
		const end = start + chunk.length;
		const touching = patches.filter((p) => p.at < end && p.at + p.bytes.length > start);
		const out = touching.length ? Buffer.from(chunk) : chunk;
		for (const { at, bytes } of touching) {
			const from = Math.max(at, start);
			out.set(bytes.subarray(from - at, end - at), from - start);
		}
		start = end;
		yield out;
	}
}
