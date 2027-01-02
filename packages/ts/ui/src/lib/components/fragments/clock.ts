/** Such as 1:05, or 1:02:05 with hours. */
export function clock(seconds: number): string {
	const [h, m, s] = [seconds / 3600, (seconds / 60) % 60, seconds % 60].map(Math.floor);
	const tail = `${m}:${String(s).padStart(2, '0')}`;
	return h ? `${h}:${tail.padStart(5, '0')}` : tail;
}
