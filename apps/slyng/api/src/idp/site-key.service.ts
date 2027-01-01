import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
	canonicalize,
	concatBytes,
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

	/** Adds `site`, `site_key` and the signature. */
	async signStatement<T extends Record<string, unknown>>(statement: T) {
		const { publicKey, privateKey } = await this.siteKey();
		const unsigned = { ...statement, site: this.origin, site_key: publicKey };
		const signature = encodeMultibase(await sign(canonicalize(unsigned), privateKey));
		return { ...unsigned, signature };
	}

	/** `/.well-known/did.json`, as `did:web` describes it. */
	async didDocument() {
		const id = `did:web:${new URL(this.origin).host.replace(':', '%3A')}`;
		return {
			'@context': ['https://www.w3.org/ns/did/v1', 'https://w3id.org/security/multikey/v1'],
			id,
			verificationMethod: [
				{
					id: `${id}#site`,
					type: 'Multikey',
					controller: id,
					publicKeyMultibase: (await this.siteKey()).publicKey
				}
			],
			authentication: [`${id}#site`]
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
		if (lost) await this.kv.set('site', 'key', value);
		else await this.kv.createIfAbsent('site', 'key', value);
		// Another copy of the server may have been faster.
		return (await read()) as SiteKey;
	}
}
