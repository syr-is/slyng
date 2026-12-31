import { WsOp } from '@slyng/types';
import { expect, it, vi } from 'vitest';
import { AuditLogService } from './audit-log.service';

it('shows new entries only to those who may read the audit log', async () => {
	const emitToUser = vi.fn();
	const service = new AuditLogService(
		{ create: async (row: object) => row } as never,
		{} as never,
		{ hasPermission: async (did: string) => did === 'did:syr:admin' } as never,
		{
			getChannelSubscribers: () => new Set(['did:syr:member', 'did:syr:admin']),
			emitToUser
		} as never
	);
	await service.record({
		serverId: 'server:books',
		actorId: 'did:syr:admin',
		action: 'member_kick',
		targetKind: 'member',
		targetId: 'did:syr:other',
		reason: 'private'
	});
	await vi.waitFor(() => expect(emitToUser).toHaveBeenCalled());
	expect(emitToUser).toHaveBeenCalledOnce();
	expect(emitToUser).toHaveBeenCalledWith(
		'did:syr:admin',
		expect.objectContaining({ op: WsOp.AUDIT_LOG_APPEND })
	);
});
