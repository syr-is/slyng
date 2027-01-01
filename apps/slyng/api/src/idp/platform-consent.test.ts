import { initCryptoWasm } from '@slyng/idp-crypto';
import { beforeAll, expect, it, vi } from 'vitest';
import { PlatformController } from './platform.controller';
import { PlatformService } from './platform.service';

beforeAll(() => initCryptoWasm());

it('only sends the sign-in code to the site that asks', async () => {
	const setPendingDelegation = vi.fn();
	const controller = Object.assign(Object.create(PlatformController.prototype), {
		identities: { findByDid: async () => ({ did: 'did:syr:a' }) },
		accounts: { findByDid: async () => ({ id: 'local_account:a' }) },
		accountService: { getPublicUrl: () => 'https://home.example' },
		store: { setPendingDelegation, registrationExpiresIn: 600 }
	}) as PlatformController;
	const ask = (callback_url: string) =>
		controller.register({
			did: 'did:syr:a',
			platform_origin: 'https://chat.example',
			platform_name: 'Chat',
			callback_url,
			scopes: ['identity:read']
		} as Parameters<PlatformController['register']>[0]);

	for (const callback of [
		'https://evil.example/callback',
		'https://chat.example.evil.example/callback',
		'http://chat.example/callback',
		'javascript:alert(1)',
		'nonsense'
	]) {
		await expect(ask(callback), callback).rejects.toThrow();
	}
	expect(setPendingDelegation).not.toHaveBeenCalled();
	await ask('https://chat.example/api/auth/callback');
	expect(setPendingDelegation).toHaveBeenCalledOnce();
});

it('asks for the password again when a site was approved before', async () => {
	const service = Object.assign(Object.create(PlatformService.prototype), {
		identities: { findByDid: async () => ({ did: 'did:syr:a' }) },
		delegatedKeys: {
			findByDidAndPlatformOrigin: async () => ({ id: { id: 'key' }, public_key: 'z6Mk' })
		}
	}) as PlatformService;
	const approve = (rootSignFn: () => Promise<{ signature: string }>) =>
		service.createPlatformDelegation({
			did: 'did:syr:a',
			platformOrigin: 'https://chat.example',
			platformName: 'Chat',
			rootSignFn
		});

	await expect(approve(() => Promise.reject(new Error('Aegis decryption failed')))).rejects.toThrow(
		'Aegis'
	);
	expect(await approve(async () => ({ signature: 'z' }))).toEqual({
		delegatePublicKey: 'z6Mk',
		delegatedKeyId: 'key'
	});
});
