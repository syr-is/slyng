import { ConflictException, HttpException, Injectable, Logger } from '@nestjs/common';
import { createAegisBundle } from '@slyng/idp-crypto';
import type { AccountSecurity, RecoveryCode, SecondFactorProof } from '@slyng/types';
import type { AccountRecoverDto, PasswordChangeDto } from '../dto';
import { AuthService } from '../auth/auth.service';
import { ChatGateway } from '../gateway/chat.gateway';
import { AccountService, type NewLocalSession } from './account.service';
import { IdpAuditService } from './idp-audit.service';
import { IdpCryptoService } from './idp-crypto.service';
import {
	IdentityRepository,
	LocalAccountRepository,
	type IdentityRow,
	type LocalAccountRow
} from './idp.repository';
import { normaliseRecoveryCode } from './recovery-code';
import { SecondFactorService } from './second-factor.service';

/**
 * Changing a password and getting back in without one. The identity key is
 * locked with the password, so both mean opening the key and locking it again.
 */
@Injectable()
export class CredentialsService {
	private readonly logger = new Logger(CredentialsService.name);

	constructor(
		private readonly accountService: AccountService,
		private readonly accounts: LocalAccountRepository,
		private readonly identities: IdentityRepository,
		private readonly crypto: IdpCryptoService,
		private readonly authService: AuthService,
		private readonly secondFactor: SecondFactorService,
		private readonly audit: IdpAuditService,
		private readonly gateway: ChatGateway
	) {}

	async security(did: string): Promise<AccountSecurity> {
		const identity = await this.identities.findByDid(did);
		const created = identity?.recovery && identity.recovery_created_at;
		return {
			has_password: !!identity?.aegis_ct,
			recovery_code_created_at: created ? new Date(created).toISOString() : null,
			...(await this.secondFactor.status(did))
		};
	}

	/** Every other sign-in ends, so a stolen session doesn't outlive the change. */
	async changePassword(did: string, input: PasswordChangeDto, sessionId?: string): Promise<void> {
		const { account, identity } = await this.verify(
			did,
			input.current_password,
			input.second_factor
		);
		const bundle = await this.crypto.withSeed({
			bundle: this.crypto.aegisBundleFromIdentity(identity),
			password: input.current_password,
			action: (seed) => createAegisBundle(seed, input.new_password)
		});
		await this.replace(account, identity, input.new_password, { bundle });
		await this.endSessions(did, 'Your password was changed. Sign in again.', sessionId);
		this.record(did, 'password_change');
	}

	/** A fresh code. The one before it stops working. */
	async createRecoveryCode(
		did: string,
		password: string,
		proof?: SecondFactorProof
	): Promise<RecoveryCode> {
		const { identity } = await this.verify(did, password, proof);
		const { code, bundle } = await this.crypto.withSeed({
			bundle: this.crypto.aegisBundleFromIdentity(identity),
			password,
			action: (seed) => this.crypto.createRecovery(seed)
		});
		const saved = await this.identities.setRecovery(
			did,
			identity.aegis_ct as string,
			bundle,
			new Date()
		);
		if (!saved) throw new ConflictException('Your account changed just now. Try again.');
		this.record(did, 'recovery_code_create');
		return { recovery_code: code };
	}

	/**
	 * Used codes are spent: the account comes back with a new one. The second
	 * factor still applies, or the code would be a way around it.
	 */
	async recover(input: AccountRecoverDto): Promise<NewLocalSession> {
		const account = await this.accounts.findByUsername(input.username);
		const identity = account?.did ? await this.identities.findByDid(account.did) : null;
		if (!account || !identity?.recovery) {
			// Same work and same answer as a wrong code.
			await this.crypto.dummyVerify();
			throw this.noMatch();
		}

		const { bundle, recovery } = await this.crypto
			.withSeed({
				bundle: identity.recovery,
				password: normaliseRecoveryCode(input.recovery_code),
				action: async (seed) => ({
					bundle: await createAegisBundle(seed, input.new_password),
					recovery: await this.crypto.createRecovery(seed)
				})
			})
			.catch(() => {
				throw this.noMatch();
			});

		await this.secondFactor.require(identity.did, input.second_factor);
		await this.replace(account, identity, input.new_password, {
			bundle,
			recovery: recovery.bundle
		});
		await this.endSessions(identity.did, 'Your password was reset. Sign in again.');
		this.record(identity.did, 'account_recover');
		const session = await this.accountService.startSession(identity.did, input.new_password);
		return { ...session, recovery_code: recovery.code };
	}

	/** The account behind a DID, once its password and second factor are checked. */
	async verify(
		did: string,
		password: string,
		proof?: SecondFactorProof
	): Promise<{ account: LocalAccountRow; identity: IdentityRow }> {
		const account = await this.accounts.findByDid(did);
		const identity = await this.identities.findByDid(did);
		if (!account || !identity?.aegis_ct) {
			throw new HttpException('This account has no password on this server', 400);
		}
		if (!(await this.crypto.verifyPassword(account.password_hash, password))) {
			throw new HttpException('That password is wrong', 403);
		}
		await this.secondFactor.require(did, proof);
		return { account, identity };
	}

	private async replace(
		account: LocalAccountRow,
		identity: IdentityRow,
		password: string,
		locked: Pick<Parameters<IdentityRepository['replaceCredentials']>[0], 'bundle' | 'recovery'>
	): Promise<void> {
		const passwordHash = await this.crypto.hashPassword(password);
		try {
			await this.identities.replaceCredentials({
				did: identity.did,
				was: identity.aegis_ct as string,
				accountId: account.id,
				passwordHash,
				...locked
			});
		} catch (err) {
			this.logger.warn(`Credentials not replaced: ${(err as Error).message}`);
			throw new ConflictException('Your account changed just now. Try again.');
		}
	}

	private async endSessions(did: string, reason: string, keep?: string): Promise<void> {
		await this.authService.deleteSessionsFor(did, keep);
		this.gateway.endSessions(did, reason, keep);
	}

	private noMatch(): HttpException {
		return new HttpException("That username and recovery code don't match", 401);
	}

	private record(
		did: string,
		action: 'password_change' | 'recovery_code_create' | 'account_recover'
	): void {
		void this.audit.record({ actorDid: did, action, targetKind: 'identity', targetId: did });
	}
}
