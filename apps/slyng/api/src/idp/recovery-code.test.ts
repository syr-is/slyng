import { describe, expect, it } from 'vitest';
import { generateRecoveryCode, normaliseRecoveryCode } from './recovery-code';

describe('recovery codes', () => {
	it('are long, grouped and different each time', () => {
		const codes = new Set(Array.from({ length: 50 }, generateRecoveryCode));
		expect(codes.size).toBe(50);
		for (const code of codes)
			expect(code).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){6}[0-9A-HJKMNP-TV-Z]{4}$/);
	});

	it('survive being copied out by hand', () => {
		const code = generateRecoveryCode();
		const plain = code.replace(/-/g, '');
		expect(normaliseRecoveryCode(code)).toBe(plain);
		expect(normaliseRecoveryCode(` ${code.toLowerCase().replace(/-/g, ' ')} `)).toBe(plain);
		expect(normaliseRecoveryCode('oil0-1')).toBe('01101');
	});
});
