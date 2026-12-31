/**
 * An Ed25519 keypair.
 */
export interface Keypair {
  publicKey: Uint8Array;
  privateKey: Uint8Array;
}

/**
 * A rotation statement (v2), signed by the RETIRING (`prevRoot`) key,
 * authorizing a new root key to succeed it. Statements chain by `seq`.
 */
export interface RotationStatement {
  did: string;
  seq: number; // 1-based, strictly increasing, no gaps
  prevRoot: string; // multibase of the retiring key (genesis for seq === 1)
  newRoot: string; // multibase of the incoming root key
  rotatedAt: string; // ISO 8601 timestamp (RFC 3339)
  signature: string; // multibase-encoded Ed25519 signature over the JCS payload
}

/** An ordered rotation chain for a single DID. */
export type RotationChain = RotationStatement[];

/** Both signatures of a root key: Ed25519 and ML-DSA-65. */
export interface RootSignature {
  signature: string;
  pq_signature: string;
}

/** What an ID with a hash is the hash of. */
export interface GenesisRecord {
  type: "syr.genesis/0.1";
  root: string;
  pq_root: string;
  /** Kept free for the fingerprint of a backup key. */
  next: null;
  created_at: string;
  nonce: string;
}

/** A new pair of root keys, signed by the pair before. */
export interface RootRotation extends RootSignature {
  type: "syr.rotation/0.2";
  did: string;
  seq: number;
  /** The ID of the rotation before, or of the genesis record. */
  previous: string;
  root: string;
  pq_root: string;
  rotated_at: string;
}

/** An older ID says where it went, signed with its own root key. */
export interface MovedStatement {
  type: "syr.moved/0.1";
  did: string;
  to: string;
  moved_at: string;
  signature: string;
}

/** The root keys that count now. Without `pq_root`, it is an older ID. */
export interface CurrentRoot {
  root: string;
  pq_root: string | null;
  seq: number;
}

/** What a home publishes about the root keys of an identity. */
export interface RootHistory {
  /** Only for an ID with a hash, and then always. */
  genesis?: GenesisRecord | null;
  rotations: RootRotation[] | RotationStatement[];
}

/** Sigil (PIEF) KDF parameters */
export interface SigilKdf {
  name: string;
  salt: string;
  mem: number;
  it: number;
  par: number;
}

/** Sigil (PIEF) encryption parameters */
export interface SigilEnc {
  name: string;
  nonce: string;
  ct: string;
  tag: string;
}

/** Sigil (PIEF) encrypted object */
export interface SigilObject {
  v: number;
  kdf: SigilKdf;
  enc: SigilEnc;
  pub: string;
}

/** Aegis (CIGP) KDF parameters */
export interface AegisKdfParams {
  mem: number;
  it: number;
  par: number;
}

/** Aegis (CIGP) encrypted bundle */
export interface AegisBundle {
  pub: string;
  salt: string;
  nonce: string;
  ct: string;
  tag: string;
  kdf: AegisKdfParams;
}
