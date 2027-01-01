import { ACTION_HEADER, callFromHeader, webCryptoSigner } from '@slyng/key-trees';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { idpJson, RequestError } from '../idp-fetch.js';
import { signedJson, startSigning } from './device-key.js';
import { forgetKey, loadKey, saveKey } from './key-store.js';

vi.mock('../idp-fetch.js', async (original) => ({ ...(await original()), idpJson: vi.fn() }));
vi.mock('../host.js', () => ({ getHost: () => '' }));
vi.mock('./key-store.js', () => ({ forgetKey: vi.fn(async () => {}), loadKey: vi.fn(), saveKey: vi.fn() }));

const DID = 'did:syr:zQmInes';
const doing = { action: 'messages.send', target: { channel: 'channel:a' }, body: { kind: 'send' } };
const post = { method: 'POST', body: '{}' };
const send = () => signedJson('/messages', post, doing);
const sent = vi.mocked(idpJson);
/** The signatures that went along, null for a request without one. */
const headers = () =>
	sent.mock.calls
		.filter(([path]) => path === '/messages')
		.map(([, init]) => (init?.headers as Record<string, string>)?.[ACTION_HEADER] ?? null);

beforeEach(async () => {
	vi.clearAllMocks();
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	vi.stubGlobal('indexedDB', {});
	vi.stubGlobal('navigator', {
		userAgent: '',
		locks: { request: (_: string, work: () => unknown) => work() }
	});
	const pair = (await crypto.subtle.generateKey('Ed25519', false, ['sign', 'verify'])) as CryptoKeyPair;
	vi.mocked(loadKey).mockResolvedValue({
		pair,
		grant_id: 'sha256-grant',
		site: 'https://chat.example',
		ahead: 3_600_000
	});
	sent.mockImplementation(async (path) =>
		path === '/connections/devices' ? [{ current: true, grant_id: 'sha256-grant' }] : { ok: true }
	);
	await startSigning(DID);
});

describe('signing on this device', () => {
	it('sends the signature along, by the clock of the site', async () => {
		await send();
		const [header] = headers();
		const { action, salt } = callFromHeader(header!) as never as {
			action: Record<string, string>;
			salt: string;
		};
		expect(action).toMatchObject({
			did: DID,
			grant: 'sha256-grant',
			site: 'https://chat.example',
			action: 'messages.send'
		});
		expect(salt.length).toBeGreaterThanOrEqual(16);
		expect(Date.parse(action.issued_at) - Date.now()).toBeGreaterThan(3_500_000);
		const { key } = await webCryptoSigner((await vi.mocked(loadKey).mock.results[0].value).pair);
		expect(action.key).toBe(key);
		expect(saveKey).not.toHaveBeenCalled();
	});

	it('sends again without it if it was refused, and makes a new key', async () => {
		sent.mockRejectedValueOnce(new RequestError('Ended', 403, { code: 'grant_revoked' }));
		await expect(send()).resolves.toEqual({ ok: true });
		expect(headers()).toEqual([expect.any(String), null]);
		expect(forgetKey).toHaveBeenCalledOnce();
	});

	it('never sends again for another reason', async () => {
		const full = new RequestError('Too long', 400, { message: 'Too long' });
		sent.mockRejectedValueOnce(full);
		await expect(send()).rejects.toBe(full);
		sent.mockRejectedValueOnce(new TypeError('Failed to fetch'));
		await expect(send()).rejects.toThrow('Failed to fetch');
		expect(headers()).toHaveLength(2);
	});

	it('goes without a signature while another account starts', async () => {
		vi.stubGlobal('indexedDB', undefined);
		await startSigning('did:syr:zQmBen');
		await send();
		expect(headers()).toEqual([null]);
	});
});
