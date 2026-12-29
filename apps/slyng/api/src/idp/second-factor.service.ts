import { BadRequestException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
	generateAuthenticationOptions,
	generateRegistrationOptions,
	verifyAuthenticationResponse,
	verifyRegistrationResponse,
	type AuthenticationResponseJSON,
	type RegistrationResponseJSON
} from '@simplewebauthn/server';
import {
	SECOND_FACTOR_REQUIRED,
	stringToRecordId,
	type BackupCodes,
	type PasskeyAdd,
	type SecondFactorProof,
	type SecondFactorRequired,
	type SecondFactorStatus,
	type TotpSetup
} from '@slyng/types';
import { IdpAuditService } from './idp-audit.service';
import { IdpCryptoService } from './idp-crypto.service';
import { KvService } from './kv.service';
import { normaliseRecoveryCode, randomCode } from './recovery-code';
import { SecondFactorRepository, type SecondFactorRow } from './second-factor.repository';
import { keyedHash, seal, unseal } from './server-secret';
import { base32, matchTotp, newTotpSecret, totpUrl } from './totp';

const CHALLENGE = 'webauthn_challenge';
const CHALLENGE_TTL_SECONDS = 5 * 60;
const ATTEMPTS = 'second_factor_attempts';
const MAX_WRONG = 8;
const WRONG_TTL_SECONDS = 15 * 60;
const BACKUP_CODES = 10;

/**
 * A second proof next to the password: an authenticator app, a passkey, or a
 * backup code. It proves who is asking. It doesn't unlock the identity key,
 * which stays the job of the password, so a passkey can't be used alone.
 */
@Injectable()
export class SecondFactorService {
	constructor(
		private readonly factors: SecondFactorRepository,
		private readonly crypto: IdpCryptoService,
		private readonly kv: KvService,
		private readonly config: ConfigService,
		private readonly audit: IdpAuditService
	) {}

	async status(did: string): Promise<SecondFactorStatus> {
		const rows = await this.factors.findActive(did);
		return {
			factors: rows
				.filter((r) => r.method !== 'backup')
				.map((r) => ({
					id: stringToRecordId.encode(r.id),
					method: r.method as 'totp' | 'passkey',
					name: r.name ?? 'Authenticator app',
					created_at: new Date(r.created_at).toISOString(),
					last_used_at: r.last_used_at ? new Date(r.last_used_at).toISOString() : null
				})),
			backup_codes_left: rows.filter((r) => r.method === 'backup').length
		};
	}

	/**
	 * Let the request through, or refuse it saying which proofs would do. Call
	 * it only once the password was right: the answer reveals that there is a
	 * second factor, and wrong guesses lock the account for a while.
	 */
	async require(did: string, proof?: SecondFactorProof): Promise<void> {
		const rows = await this.factors.findActive(did);
		if (!rows.some((r) => r.method !== 'backup')) return;
		if (!proof) throw await this.refusal(did, rows, 'Confirm this is you');

		// Counted before checking, so guesses sent at the same time all count.
		const tries = await this.kv.countUp(ATTEMPTS, did, WRONG_TTL_SECONDS).catch((err: Error) => {
			// Two at the same moment: this one wasn't counted, so it isn't checked.
			if (/conflict/i.test(err.message)) {
				throw new HttpException('One at a time. Try again.', 429);
			}
			throw err;
		});
		if (tries > MAX_WRONG) {
			throw new HttpException('Too many wrong codes. Try again in 15 minutes.', 429);
		}
		if (!(await this.check(did, rows, proof))) {
			throw await this.refusal(did, rows, "That didn't work. Try again.");
		}
		await this.kv.delete(ATTEMPTS, did);
	}

	async startTotp(did: string, username: string): Promise<TotpSetup> {
		const rows = await this.factors.findActive(did);
		if (rows.some((r) => r.method === 'totp')) {
			throw new BadRequestException('You already have an authenticator app. Remove it first.');
		}
		const secret = newTotpSecret();
		await this.factors.deleteWhere({ did, method: 'totp', pending: true });
		await this.factors.create({
			did,
			method: 'totp',
			pending: true,
			name: 'Authenticator app',
			secret: seal(this.crypto.serverSecret(), 'totp', secret),
			created_at: new Date()
		});
		return { secret: base32(secret), url: totpUrl(secret, this.rpId(), username) };
	}

	/** Switch the app on, once a code shows it was set up properly. */
	async confirmTotp(did: string, code: string): Promise<BackupCodes> {
		const row = await this.factors.findOne({ did, method: 'totp', pending: true });
		if (!row) throw new BadRequestException('Start again: this setup is no longer open');
		if (!(await this.useTotp(row, code))) {
			throw new BadRequestException("That code didn't match. Check the time on your phone.");
		}
		return this.added(did, 'totp');
	}

	async passkeyOptions(did: string, username: string) {
		const existing = (await this.factors.findActive(did)).filter((r) => r.method === 'passkey');
		const options = await generateRegistrationOptions({
			rpName: 'Slyng',
			rpID: this.rpId(),
			userName: username,
			attestationType: 'none',
			excludeCredentials: existing.map(credentialRef),
			authenticatorSelection: { residentKey: 'discouraged', userVerification: 'preferred' }
		});
		await this.keepChallenge(did, options.challenge, 'add');
		return options;
	}

	async addPasskey(did: string, input: PasskeyAdd): Promise<BackupCodes> {
		const result = await verifyRegistrationResponse({
			response: input.response as unknown as RegistrationResponseJSON,
			expectedChallenge: (challenge) => this.useChallenge(did, challenge, 'add'),
			expectedOrigin: this.origin(),
			expectedRPID: this.rpId(),
			requireUserVerification: false
		}).catch(() => null);
		if (!result?.verified) throw new BadRequestException("That passkey couldn't be added");
		const { credential } = result.registrationInfo;
		await this.factors.create({
			did,
			method: 'passkey',
			name: input.name,
			credential_id: credential.id,
			public_key: Buffer.from(credential.publicKey).toString('base64url'),
			counter: credential.counter,
			transports: credential.transports ?? [],
			created_at: new Date()
		});
		return this.added(did, 'passkey');
	}

	/** Backup codes go with the last factor: alone they would protect nothing. */
	async remove(did: string, id: string): Promise<void> {
		const row = await this.factors.findById(id);
		if (!row || row.did !== did || row.method === 'backup') {
			throw new NotFoundException('Not found');
		}
		await this.factors.delete(row.id);
		const left = await this.factors.findActive(did);
		if (left.every((r) => r.method === 'backup')) {
			await this.factors.deleteWhere({ did, method: 'backup' });
		}
		this.record(did, 'second_factor_remove', row.method);
	}

	async newBackupCodes(did: string): Promise<BackupCodes> {
		const rows = await this.factors.findActive(did);
		if (rows.every((r) => r.method === 'backup')) {
			throw new BadRequestException('Add an authenticator app or a passkey first');
		}
		const codes = await this.makeBackupCodes(did);
		this.record(did, 'backup_codes_create');
		return codes;
	}

	private async check(
		did: string,
		rows: SecondFactorRow[],
		proof: SecondFactorProof
	): Promise<boolean> {
		if (proof.method === 'backup') {
			return this.factors.useBackupCode(did, this.hashCode(proof.code));
		}
		if (proof.method === 'totp') {
			const row = rows.find((r) => r.method === 'totp');
			return !!row && this.useTotp(row, proof.code);
		}
		const row = rows.find((r) => r.method === 'passkey' && r.credential_id === proof.response.id);
		if (!row?.credential_id || !row.public_key) return false;
		const result = await verifyAuthenticationResponse({
			response: proof.response as unknown as AuthenticationResponseJSON,
			expectedChallenge: (challenge) => this.useChallenge(did, challenge, 'use'),
			expectedOrigin: this.origin(),
			expectedRPID: this.rpId(),
			requireUserVerification: false,
			credential: {
				id: row.credential_id,
				publicKey: new Uint8Array(Buffer.from(row.public_key, 'base64url')),
				counter: row.counter ?? 0,
				transports: row.transports
			}
		}).catch(() => null);
		if (!result?.verified) return false;
		await this.factors.merge(row.id, {
			counter: result.authenticationInfo.newCounter,
			last_used_at: new Date()
		});
		return true;
	}

	private async useTotp(row: SecondFactorRow, code: string): Promise<boolean> {
		const secret = unseal(this.crypto.serverSecret(), 'totp', row.secret as string);
		const step = matchTotp(secret, code);
		return step !== null && this.factors.useStep(row.id, step);
	}

	private async refusal(
		did: string,
		rows: SecondFactorRow[],
		message: string
	): Promise<HttpException> {
		const passkeys = rows.filter((r) => r.method === 'passkey');
		const body: SecondFactorRequired = {
			code: SECOND_FACTOR_REQUIRED,
			message,
			methods: [...new Set(rows.map((r) => r.method))]
		};
		if (passkeys.length) {
			const options = await generateAuthenticationOptions({
				rpID: this.rpId(),
				allowCredentials: passkeys.map(credentialRef),
				userVerification: 'preferred'
			});
			await this.keepChallenge(did, options.challenge, 'use');
			body.passkey = { ...options };
		}
		return new HttpException(body, 401);
	}

	private keepChallenge(did: string, challenge: string, use: 'add' | 'use'): Promise<void> {
		return this.kv.set(CHALLENGE, challenge, { did, use }, CHALLENGE_TTL_SECONDS);
	}

	private async useChallenge(did: string, challenge: string, use: 'add' | 'use') {
		return (await this.kv.consumeMatching(CHALLENGE, challenge, { did, use })) !== null;
	}

	private async added(did: string, method: string): Promise<BackupCodes> {
		this.record(did, 'second_factor_add', method);
		const { backup_codes_left } = await this.status(did);
		return backup_codes_left ? { backup_codes: [] } : this.makeBackupCodes(did);
	}

	private async makeBackupCodes(did: string): Promise<BackupCodes> {
		const backup_codes = Array.from({ length: BACKUP_CODES }, () => randomCode(12));
		await this.factors.replaceBackupCodes(
			did,
			backup_codes.map((c) => this.hashCode(c))
		);
		return { backup_codes };
	}

	private hashCode(code: string): string {
		return keyedHash(this.crypto.serverSecret(), 'backup-code', normaliseRecoveryCode(code));
	}

	private origin(): string {
		return new URL(this.config.get('PUBLIC_URL', 'http://localhost:5174')).origin;
	}

	private rpId(): string {
		return new URL(this.origin()).hostname;
	}

	private record(
		did: string,
		action: 'second_factor_add' | 'second_factor_remove' | 'backup_codes_create',
		method?: string
	): void {
		void this.audit.record({
			actorDid: did,
			action,
			targetKind: 'identity',
			targetId: did,
			...(method ? { metadata: { method } } : {})
		});
	}
}

const credentialRef = (row: SecondFactorRow) => ({
	id: row.credential_id as string,
	transports: row.transports
});
