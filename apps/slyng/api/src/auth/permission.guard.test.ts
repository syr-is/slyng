import { Permissions } from '@slyng/types';
import { describe, expect, it } from 'vitest';
import { REQUIRE_PERMISSION_KEY } from './require-permission.decorator';
import { PermissionGuard } from './permission.guard';

/** Asks for MANAGE_MESSAGES as someone who holds these. */
async function ask(held: bigint, params: Record<string, string>) {
	const guard = new PermissionGuard(
		{
			getAllAndOverride: (key: string) =>
				key === REQUIRE_PERMISSION_KEY ? 'MANAGE_MESSAGES' : undefined
		} as never,
		{ computePermissions: async () => held } as never,
		{ resolveRouteServerId: async () => 'server:1' } as never
	);
	const context = {
		getHandler: () => null,
		getClass: () => null,
		getType: () => 'http',
		switchToHttp: () => ({ getRequest: () => ({ user: { id: 'did:syr:teo' }, params }) })
	};
	return guard.canActivate(context as never).then(
		() => 'allowed',
		(error) => error.getResponse().missing
	);
}

describe('the permission a route needs', () => {
	const { READ_MESSAGES, MANAGE_MESSAGES } = Permissions;
	const channel = { channelId: 'channel:1' };
	it('is named when it is the one that is missing', async () => {
		expect(await ask(READ_MESSAGES, channel)).toBe('MANAGE_MESSAGES');
		expect(await ask(READ_MESSAGES | MANAGE_MESSAGES, channel)).toBe('allowed');
	});
	it('is not named to someone who cannot see the channel', async () => {
		expect(await ask(0n, channel)).toBe('READ_MESSAGES');
		expect(await ask(MANAGE_MESSAGES, channel)).toBe('READ_MESSAGES');
	});
	it('does not ask for reading outside a channel', async () => {
		expect(await ask(MANAGE_MESSAGES, { serverId: 'server:1' })).toBe('allowed');
	});
});
