import { describe as group, expect, it } from 'vitest';
import { describe, effectiveLevel, type Notice } from './notification-text';

const notice: Notice = {
	reason: 'mention',
	sender: 'Maren',
	channelId: 'channel:a',
	channelName: 'lounge',
	serverId: 'server:b',
	serverName: 'Repair Club',
	content: 'Hey <@did:syr:z6Mk>,  bring   the saw',
	hasFile: false,
	hasPoll: false
};

group('describe', () => {
	it('says who and where, never what, without previews', () => {
		const message = describe(notice, false);
		expect(message).toMatchObject({
			title: 'Maren mentioned you',
			body: '#lounge in Repair Club',
			url: '/channels/server%3Ab/channel%3Aa'
		});
		const direct = { ...notice, reason: 'direct' as const, serverId: null };
		expect(JSON.stringify([message, describe(direct, false)])).not.toContain('saw');
		expect(describe(direct, false).url).toBe('/channels/@me/channel%3Aa');
	});

	it('shows readable text with previews', () => {
		expect(describe(notice, true).body).toBe('Hey @someone, bring the saw');
		expect(describe({ ...notice, content: '', hasFile: true }, true).body).toBe('Sent a file');
		expect(describe({ ...notice, content: 'x'.repeat(500) }, true).body).toHaveLength(180);
	});
});

group('effectiveLevel', () => {
	it('goes from the channel to the server to the default', () => {
		const levels = new Map([
			['server:b', 'none' as const],
			['channel:a', 'all' as const]
		]);
		expect(effectiveLevel(levels, 'channel:a', 'server:b', 'mentions')).toBe('all');
		expect(effectiveLevel(levels, 'channel:c', 'server:b', 'mentions')).toBe('none');
		expect(effectiveLevel(levels, 'channel:c', null, 'all')).toBe('all');
	});
});
