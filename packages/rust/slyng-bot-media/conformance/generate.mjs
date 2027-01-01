// Makes call-keys.json with the code the apps run, for the tests in keys.rs.
// Run `pnpm --filter @slyng/call-keys build` first, then this.
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const source = new URL("../../../ts/call-keys/", import.meta.url);
const { callCode, createCallKeyPair, createMediaKey, sealMediaKey, StreamBox } =
  await import(new URL("dist/index.js", source));
const noble = createRequire(source).resolve("@noble/post-quantum/ml-kem.js");
const { ml_kem768 } = await import(noble);

const read = (name) => JSON.parse(readFileSync(new URL(`src/${name}`, source)));
const text = (bytes) => Buffer.from(bytes).toString("base64url");
const bytes = (encoded) => new Uint8Array(Buffer.from(encoded, "base64url"));
const fromHex = (hex) => text(Buffer.from(hex, "hex"));

// The apps' private keys can't be read, so this makes one that can.
const extractable = async () => {
  const { generateKey } = crypto.subtle;
  crypto.subtle.generateKey = (algorithm, _, uses) =>
    generateKey.call(crypto.subtle, algorithm, true, uses);
  const pair = await createCallKeyPair().finally(
    () => delete crypto.subtle.generateKey,
  );
  const { d } = await crypto.subtle.exportKey("jwk", pair.privateKey);
  return { pair, d };
};
const [maren, teo] = [await extractable(), await extractable()];
const plain = ({ pair, d }) => ({
  private: d,
  public: pair.publicKey,
  kem_secret: text(pair.kem.secretKey),
  kem_public: text(pair.kem.publicKey),
  pq_key_hash: pair.pqKeyHash,
});

const sealed = [];
for (const epoch of [0, 1, 17, 4_000_000_000]) {
  const key = createMediaKey(epoch);
  const to = { publicKey: teo.pair.publicKey, kemKey: teo.pair.kem.publicKey };
  const message = await sealMediaKey(maren.pair, to, "call", "maren", key);
  sealed.push({ epoch, key: text(key.bytes), message: text(message) });
}

const person = (did, { publicKey, pqKeyHash }) => ({
  did,
  publicKey,
  pqKeyHash,
});
const codes = [];
for (const people of [
  [person("did:syr:teo", teo.pair), person("did:syr:maren", maren.pair)],
  // Sorted by what JavaScript thinks is first.
  [
    person("did:\u{1F600}", maren.pair),
    person("did:\uFF5E", teo.pair),
    person("a", maren.pair),
  ],
]) {
  codes.push({ people, code: await callCode(people) });
}

const stream = [];
for (const epoch of [3, 20]) {
  const box = new StreamBox("call", "maren");
  const key = createMediaKey(epoch);
  box.setKey("maren", key);
  const topic = "slyng.stream.want";
  const content = {
    type: "slyng.stream-want/0.1",
    stream: "x".repeat(24),
    subtitles: "ñ 1",
  };
  const message = text(await box.seal(topic, content));
  stream.push({ epoch, key: text(key.bytes), topic, content, message });
}

const made = read("sealing.vector.json");
const kem = ml_kem768.keygen(bytes(made.kem_seed));
const openssl = {
  receiver: {
    private: made.receiver.private.d,
    public: made.receiver.public,
    kem_secret: text(kem.secretKey),
    kem_public: text(kem.publicKey),
    pq_key_hash: made.kem_public_hash,
  },
  sender: made.sender.public,
  ...{
    purpose: made.purpose,
    context: made.context,
    plain: made.plain,
    message: made.message,
  },
};
const nist = read("ml-kem.vectors.json").decapsulation.map(
  ({ tcId, dk, c, k }) => ({
    id: tcId,
    ...{ dk: fromHex(dk), c: fromHex(c), k: fromHex(k) },
  }),
);

const all = {
  maren: plain(maren),
  teo: plain(teo),
  sealed,
  codes,
  stream,
  openssl,
  nist,
};
writeFileSync(
  new URL("call-keys.json", import.meta.url),
  `${JSON.stringify(all, null, "\t")}\n`,
);
