import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
	canonicalize,
	concatBytes,
	decodeMultibase,
	ED25519_MULTICODEC_PREFIX,
	encodeMultibase,
	generateRootKeypair,
	sign
} from '@slyng/idp-crypto';
import { IdpCryptoService } from './idp-crypto.service';
import { KvService } from './kv.service';
import { seal, unseal } from './server-secret';

interface SiteKey {
	publicKey: string;
	privateKey: Uint8Array;
}

/** The site's own key, for what it states about people to other software. */
@Injectable()
export class SiteKeyService {
	private readonly logger = new Logger(SiteKeyService.name);
	private key?: Promise<SiteKey>;

	constructor(
		private readonly kv: KvService,
		private readonly crypto: IdpCryptoService,
		private readonly config: ConfigService
	) {}

	get origin(): string {
		return new URL(this.config.get('PUBLIC_URL', 'http://localhost:5174')).origin;
	}

	/** The key in use first, then the ones it replaced, which still prove older receipts. */
	async publicKeys(): Promise<string[]> {
		const { publicKey } = await this.siteKey();
		return [publicKey, ...((await this.kv.get<string[]>('site', 'retired_keys')) ?? [])];
	}

	/** As it is: whoever calls this puts the key where the statement wants it. */
	async sign<T extends object>(statement: T): Promise<T & { signature: string }> {
		const { privateKey } = await this.siteKey();
		return {
			...statement,
			signature: encodeMultibase(await sign(canonicalize(statement as Record<string, unknown>), privateKey))
		};
	}

	/** Adds `site`, `site_key` and the signature. */
	async signStatement<T extends Record<string, unknown>>(statement: T) {
		const { publicKey } = await this.siteKey();
		return this.sign({ ...statement, site: this.origin, site_key: publicKey });
	}

	/** A JWT, for software that knows OpenID Connect rather than our statements. */
	async signJwt(typ: string, claims: Record<string, unknown>): Promise<string> {
		const { publicKey, privateKey } = await this.siteKey();
		const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
		const text = `${part({ alg: 'EdDSA', typ, kid: publicKey })}.${part(claims)}`;
		return `${text}.${Buffer.from(await sign(text, privateKey)).toString('base64url')}`;
	}

	/** The key that `signJwt` uses, as a JWK. The same one as under `authentication` below. */
	async jwks() {
		const { publicKey } = await this.siteKey();
		const raw = decodeMultibase(publicKey).slice(ED25519_MULTICODEC_PREFIX.length);
		const x = Buffer.from(raw).toString('base64url');
		return { keys: [{ kty: 'OKP', crv: 'Ed25519', x, kid: publicKey, alg: 'EdDSA', use: 'sig' }] };
	}

	/** `/.well-known/did.json`, as `did:web` describes it. */
	async didDocument() {
		const id = `did:web:${new URL(this.origin).host.replace(':', '%3A')}`;
		const [current, ...retired] = await this.publicKeys();
		const method = (publicKeyMultibase: string, name: string) => ({
			id: `${id}#${name}`,
			type: 'Multikey',
			controller: id,
			publicKeyMultibase
		});
		return {
			'@context': ['https://www.w3.org/ns/did/v1', 'https://w3id.org/security/multikey/v1'],
			id,
			verificationMethod: [
				method(current, 'site'),
				...retired.map((key) => method(key, key))
			],
			authentication: [`${id}#site`],
			assertionMethod: [`${id}#site`, ...retired.map((key) => `${id}#${key}`)]
		};
	}

	private siteKey(): Promise<SiteKey> {
		this.key ??= this.load().catch((err) => {
			this.key = undefined;
			throw err;
		});
		return this.key;
	}

	private async load(): Promise<SiteKey> {
		const secret = this.crypto.serverSecret();
		const read = async (): Promise<SiteKey | null> => {
			const saved = await this.kv.get<{ publicKey: string; sealed: string }>('site', 'key');
			return (
				saved && {
					publicKey: saved.publicKey,
					privateKey: new Uint8Array(unseal(secret, 'site-key', saved.sealed))
				}
			);
		};
		let lost = false;
		try {
			const saved = await read();
			if (saved) return saved;
		} catch {
			this.logger.warn('PLATFORM_DELEGATE_SECRET changed: making a new site key');
			lost = true;
		}
		const made = await generateRootKeypair();
		const publicKey = encodeMultibase(concatBytes(ED25519_MULTICODEC_PREFIX, made.publicKey));
		const value = { publicKey, sealed: seal(secret, 'site-key', made.privateKey) };
		if (lost) {
			const old = await this.kv.get<{ publicKey: string }>('site', 'key');
			const retired = (await this.kv.get<string[]>('site', 'retired_keys')) ?? [];
			if (old) await this.kv.set('site', 'retired_keys', [old.publicKey, ...retired]);
			await this.kv.set('site', 'key', value);
		}
		else await this.kv.createIfAbsent('site', 'key', value);
		// Another copy of the server may have been faster.
		return (await read()) as SiteKey;
	}
}
