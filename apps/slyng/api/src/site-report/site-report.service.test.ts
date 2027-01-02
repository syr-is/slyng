import { expect, it } from 'vitest';
import { SiteReportService } from './site-report.service';

const MAREN = 'did:syr:maren';
const TEO = 'did:syr:teo';

function setup() {
	const rows: Record<string, unknown>[] = [];
	const post = { visibility: 'public', status: 'completed', hidden: false, content: 'Spam' };
	const server = { owner_id: MAREN, name: 'Den', listed: true };
	const service = new SiteReportService(
		{
			findOne: async (want: Record<string, unknown>) =>
				rows.find((r) => Object.keys(want).every((k) => r[k] === want[k])) ?? null,
			create: async (row: Record<string, unknown>) => void rows.push(row)
		} as never,
		{ findByComposite: async () => post } as never,
		{ findById: async () => server } as never,
		{ isAdmin: async (did: string) => did === MAREN, adminDids: async () => [] } as never,
		{ record: async () => {} } as never,
		{ emitToUser: () => {} } as never
	);
	return { rows, post, server, service };
}
const ofPost = { kind: 'post', did: MAREN, id: 'p', reason: 'spam' } as const;
const ofServer = { kind: 'server', id: 'server:s', reason: 'spam' } as const;

it('takes one open report for each person and thing', async () => {
	const { rows, service } = setup();
	await service.create(TEO, ofPost);
	await service.create(TEO, ofServer);
	await expect(service.create(TEO, ofPost)).rejects.toThrow('already');
	await expect(service.create(MAREN, ofPost)).rejects.toThrow('yourself');
	expect(rows.map((r) => [r.target_did, r.content])).toEqual([
		[MAREN, 'Spam'],
		[MAREN, 'Den']
	]);
});

it('says nothing about what is not public', async () => {
	const { post, server, service } = setup();
	post.visibility = 'private';
	server.listed = false;
	await expect(service.create(TEO, ofPost)).rejects.toThrow('no longer here');
	await expect(service.create(TEO, ofServer)).rejects.toThrow('no longer here');
});

it('is only for admins to read', async () => {
	const { service } = setup();
	await expect(service.list(TEO, {})).rejects.toThrow('admin');
	await expect(service.close(TEO, 'site_report:x', 'resolved')).rejects.toThrow('admin');
});
