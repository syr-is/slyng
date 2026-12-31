/**
 * Encrypted messages the way 1.3 wrote them, from its specification and not
 * from our own code, which can only read them. In one function without anything
 * from outside, so that the end-to-end tests can run it in a page as well.
 */
export function version1() {
  const P256 = { name: "ECDH", namedCurve: "P-256" };
  const ECDSA = { name: "ECDSA", namedCurve: "P-256" };
  const utf8 = new TextEncoder();
  const write = (bytes: ArrayBuffer | Uint8Array) =>
    btoa(String.fromCharCode(...new Uint8Array(bytes)))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replace(/=+$/, "");
  const read = (text: string) =>
    Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (c) =>
      c.charCodeAt(0),
    );
  const hash = async (data: string | Uint8Array<ArrayBuffer>) =>
    write(
      await crypto.subtle.digest(
        "SHA-256",
        typeof data === "string" ? utf8.encode(data) : data,
      ),
    );
  const sign = async (key: CryptoKey, label: string, text: string) =>
    write(
      await crypto.subtle.sign(
        { name: "ECDSA", hash: "SHA-256" },
        key,
        utf8.encode(`${label}\n${text}`),
      ),
    );

  async function device() {
    const [sealing, signing] = await Promise.all([
      crypto.subtle.generateKey(P256, false, ["deriveBits"]),
      crypto.subtle.generateKey(ECDSA, false, ["sign", "verify"]),
    ]);
    const [seal_key, sign_key] = await Promise.all(
      [sealing.publicKey, signing.publicKey].map(async (key) =>
        write(await crypto.subtle.exportKey("raw", key)),
      ),
    );
    return {
      id: await hash(`${seal_key}.${sign_key}`),
      seal_key,
      sign_key,
      sealPrivate: sealing.privateKey,
      signPrivate: signing.privateKey,
    };
  }
  type Device = Awaited<ReturnType<typeof device>>;

  async function entry(
    by: Device,
    did: string,
    prev: string | null,
    change: { add: Device } | { remove: string },
  ) {
    const body = JSON.stringify({
      did,
      prev,
      by: by.id,
      at: new Date().toISOString(),
      ...("add" in change
        ? {
            add: {
              seal_key: change.add.seal_key,
              sign_key: change.add.sign_key,
            },
          }
        : change),
    });
    return {
      signed: {
        body,
        signature: await sign(by.signPrivate, "slyng device log v1", body),
      },
      head: await hash(`slyng device log v1\n${body}`),
    };
  }

  async function seal(
    key: CryptoKey,
    context: string,
    plain: Uint8Array<ArrayBuffer>,
  ) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const additionalData = utf8.encode(context);
    const sealed = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData },
      key,
      plain,
    );
    return write(new Uint8Array([...iv, ...new Uint8Array(sealed)]));
  }

  async function sealKey(
    by: Device,
    to: Device,
    channel: string,
    epoch: number,
    key: Uint8Array<ArrayBuffer>,
  ) {
    const theirs = await crypto.subtle.importKey(
      "raw",
      read(to.seal_key),
      P256,
      false,
      [],
    );
    const secret = await crypto.subtle.deriveBits(
      { name: "ECDH", public: theirs },
      by.sealPrivate,
      256,
    );
    const info = [
      "slyng message key v1",
      ...[by.seal_key, to.seal_key].sort(),
    ].join("\n");
    const shared = await crypto.subtle.deriveKey(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: new Uint8Array(),
        info: utf8.encode(info),
      },
      await crypto.subtle.importKey("raw", secret, "HKDF", false, [
        "deriveKey",
      ]),
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt"],
    );
    return seal(shared, JSON.stringify([channel, epoch, by.id, to.id]), key);
  }

  /** Its key is returned too, to write messages with. */
  async function epoch(
    by: Device,
    channel: string,
    number: number,
    heads: [string, string],
    to: Device[],
  ) {
    const key = crypto.getRandomValues(new Uint8Array(32));
    const statement = {
      channel,
      epoch: number,
      heads,
      key: await hash(key),
      by: by.id,
    };
    const body = JSON.stringify(statement);
    return {
      body,
      signature: await sign(by.signPrivate, "slyng epoch v1", body),
      keys: await Promise.all(
        to.map(async (d) => ({
          device: d.id,
          sealed: await sealKey(by, d, channel, number, key),
        })),
      ),
      key,
    };
  }

  async function message(
    by: Device,
    sender: string,
    { body, key }: { body: string; key: Uint8Array<ArrayBuffer> },
    text: string,
    attachments: unknown[] = [],
  ) {
    const { channel, epoch } = JSON.parse(body) as {
      channel: string;
      epoch: number;
    };
    const id = crypto.randomUUID();
    const label = "slyng message v1";
    const context = JSON.stringify([
      label,
      channel,
      sender,
      by.id,
      epoch,
      id,
      "message",
    ]);
    const plain = JSON.stringify({
      text,
      at: new Date().toISOString(),
      reply_to: [],
      attachments,
    });
    const bytes = utf8.encode(plain);
    const padded = new Uint8Array(Math.ceil(bytes.length / 256) * 256).fill(32);
    padded.set(bytes);
    const aes = await crypto.subtle.importKey("raw", key, "AES-GCM", false, [
      "encrypt",
    ]);
    const data = await seal(aes, context, padded);
    return {
      id,
      kind: "message" as const,
      epoch,
      device: by.id,
      data,
      signature: await sign(by.signPrivate, label, `${context}\n${data}`),
    };
  }

  /** Sealed like everything else, with a key that goes into the message. */
  async function file(text: string) {
    const key = crypto.getRandomValues(new Uint8Array(32));
    const aes = await crypto.subtle.importKey("raw", key, "AES-GCM", false, [
      "encrypt",
    ]);
    return {
      key: write(key),
      sealed: await seal(aes, "slyng file v1", utf8.encode(text)),
    };
  }

  return { device, entry, epoch, message, file };
}

export type OldDevice = Awaited<
  ReturnType<ReturnType<typeof version1>["device"]>
>;
