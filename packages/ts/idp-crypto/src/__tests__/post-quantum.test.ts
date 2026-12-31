import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { describe, expect, it } from "vitest";
import {
  createIdentity,
  createMoved,
  createRootRotation,
  currentRoot,
  deriveDid,
  generateRootKeypair,
  isValidSyrDid,
  signRoot,
  verifyByRoot,
  verifyMoved,
} from "../index";

const utf8 = (text: string) => new TextEncoder().encode(text);
const context = utf8("syr/0.1");
const long = (text: string) =>
  new Uint8Array(Buffer.from(text.slice(1), "base64url"));

/** The same calculation, with a library that shares no code with ours. */
function theirKeys(seed: Uint8Array) {
  const info = utf8("syr root ml-dsa-65 v1");
  return ml_dsa65.keygen(hkdf(sha256, seed, undefined, info, 32));
}

describe("the second root key", () => {
  it("is the same in another library", async () => {
    for (let i = 0; i < 5; i++) {
      const { privateKey: seed } = await generateRootKeypair();
      const { did, genesis } = createIdentity(seed);
      const theirs = theirKeys(seed);
      expect(long(genesis.pq_root)).toEqual(
        new Uint8Array([0x91, 0x24, ...theirs.publicKey]),
      );

      const message = utf8(`message ${i}`);
      const ours = signRoot(message, seed);
      expect(
        ml_dsa65.verify(long(ours.pq_signature), message, theirs.publicKey, {
          context,
        }),
      ).toBe(true);

      const root = currentRoot(did, { genesis, rotations: [] });
      const signed = ml_dsa65.sign(message, theirs.secretKey, { context });
      const pq_signature = `u${Buffer.from(signed).toString("base64url")}`;
      expect(verifyByRoot(message, { ...ours, pq_signature }, root)).toBe(true);
    }
  });
  it("has to sign as well", async () => {
    const { privateKey: seed } = await generateRootKeypair();
    const { did, genesis } = createIdentity(seed);
    const root = currentRoot(did, { genesis, rotations: [] });
    const signed = signRoot("hello", seed);
    expect(verifyByRoot("hello", signed, root)).toBe(true);
    expect(verifyByRoot("hello", { signature: signed.signature }, root)).toBe(
      false,
    );
    expect(verifyByRoot("hallo", signed, root)).toBe(false);
  });
});

describe("an ID with a hash", () => {
  it("needs its record, and follows new keys", async () => {
    const { privateKey: seed } = await generateRootKeypair();
    const { privateKey: next } = await generateRootKeypair();
    const { did, genesis } = createIdentity(seed);
    expect(isValidSyrDid(did)).toBe(true);
    expect(() => currentRoot(did, { rotations: [] })).toThrow(/missing/);
    const rotation = createRootRotation({ genesis, rotations: [] }, next, seed);
    const root = currentRoot(did, { genesis, rotations: [rotation] });
    expect(root).toMatchObject({ seq: 1, root: rotation.root });
    expect(verifyByRoot("hello", signRoot("hello", seed), root)).toBe(false);
    expect(verifyByRoot("hello", signRoot("hello", next), root)).toBe(true);
  });

  it("can be where an older one went", async () => {
    const { publicKey, privateKey: seed } = await generateRootKeypair();
    const old = deriveDid(publicKey);
    const { did } = createIdentity(seed);
    const root = currentRoot(old, { rotations: [] });
    const moved = createMoved(old, did, seed);
    expect(verifyMoved(moved, root)).toBe(true);
    expect(
      verifyMoved({ ...moved, moved_at: "2020-01-01T00:00:00Z" }, root),
    ).toBe(false);
  });
});
