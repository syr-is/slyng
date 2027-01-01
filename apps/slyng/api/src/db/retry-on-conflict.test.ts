import { describe, expect, it, vi } from 'vitest';
import { retryOnConflict } from './retry-on-conflict';

const conflict = () =>
	new Error(
		'Failed to commit transaction due to a read or write conflict. This transaction can be retried'
	);

describe('retryOnConflict', () => {
	it('tries again when somebody else was faster', async () => {
		const run = vi.fn(async () => 'done');
		run.mockRejectedValueOnce(conflict()).mockRejectedValueOnce(conflict());
		expect(await retryOnConflict(run)).toBe('done');
		expect(run).toHaveBeenCalledTimes(3);
	});

	it('gives up at some point, and at once for anything else', async () => {
		const never = vi.fn(async () => Promise.reject(conflict()));
		await expect(retryOnConflict(never)).rejects.toThrow('conflict');
		expect(never).toHaveBeenCalledTimes(6);
		const broken = vi.fn(async () => Promise.reject(new Error('index already contains')));
		await expect(retryOnConflict(broken)).rejects.toThrow('already contains');
		expect(broken).toHaveBeenCalledOnce();
	});
});
