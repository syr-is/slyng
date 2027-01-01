import { SecondFactorCancelled } from '@slyng/app-core/second-factor';
import { toast } from 'svelte-sonner';

/** Says what went wrong, unless they backed out themselves. */
export function tellProblem(err: unknown, fallback: string): void {
	if (err instanceof SecondFactorCancelled) return;
	toast.error(err instanceof Error ? err.message : fallback);
}
