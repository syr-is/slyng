import type { BotPart } from '@slyng/types';

/** What can be copied between the sides of a bot. */
export const PART_LABELS: Record<BotPart, string> = {
	profile: 'Profile',
	commands: 'Commands',
	dashboard: 'Dashboard',
	permissions: 'Permissions it asks for',
	website: 'Sign-in addresses'
};

export interface DiffLine {
	text: string;
	change: 'same' | 'added' | 'removed';
}

/** Line by line: what stays, what goes and what is new, in the order people read it. */
export function diffLines(now: string[], then: string[]): DiffLine[] {
	// How many lines both have in common from here on.
	const common = Array.from({ length: now.length + 1 }, () => Array(then.length + 1).fill(0));
	for (let i = now.length - 1; i >= 0; i--) {
		for (let j = then.length - 1; j >= 0; j--) {
			common[i][j] =
				now[i] === then[j]
					? common[i + 1][j + 1] + 1
					: Math.max(common[i + 1][j], common[i][j + 1]);
		}
	}
	const lines: DiffLine[] = [];
	let i = 0;
	let j = 0;
	while (i < now.length || j < then.length) {
		if (i < now.length && j < then.length && now[i] === then[j]) {
			lines.push({ text: now[i], change: 'same' });
			i++;
			j++;
		} else if (j >= then.length || (i < now.length && common[i + 1][j] >= common[i][j + 1])) {
			lines.push({ text: now[i++], change: 'removed' });
		} else lines.push({ text: then[j++], change: 'added' });
	}
	return lines;
}
