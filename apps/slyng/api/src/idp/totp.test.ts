import { describe, expect, it } from 'vitest';
import { base32, matchTotp, totpCode, totpUrl } from './totp';

const secret = Buffer.from('12345678901234567890');

describe('totp', () => {
	it('matches the RFC 6238 test vectors', () => {
		const at = (seconds: number) => totpCode(secret, Math.floor(seconds / 30));
		expect([59, 1111111109, 1111111111, 1234567890, 2000000000, 20000000000].map(at)).toEqual([
			'287082',
			'081804',
			'050471',
			'005924',
			'279037',
			'353130'
		]);
	});

	it('allows one step of clock drift, no more', () => {
		const now = 1234567890_000;
		const step = Math.floor(now / 30_000);
		expect(matchTotp(secret, ` ${totpCode(secret, step).replace(/^.../, '$& ')} `, now)).toBe(step);
		expect(matchTotp(secret, totpCode(secret, step - 1), now)).toBe(step - 1);
		expect(matchTotp(secret, totpCode(secret, step + 1), now)).toBe(step + 1);
		expect(matchTotp(secret, totpCode(secret, step - 2), now)).toBeNull();
		expect(matchTotp(secret, '', now)).toBeNull();
	});

	it('writes the secret the way authenticator apps read it', () => {
		expect(base32(secret)).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
		expect(totpUrl(secret, 'My Slyng', 'maren')).toBe(
			'otpauth://totp/My%20Slyng:maren?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=My%20Slyng'
		);
	});
});
