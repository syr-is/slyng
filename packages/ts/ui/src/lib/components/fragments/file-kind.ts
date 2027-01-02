/** What a file is, told by its name, for the small coloured tile in front of it. */
const KINDS: [RegExp, string][] = [
	[/^pdf$/, 'bg-rose-500/20 text-rose-700 dark:text-rose-300'],
	[/^(docx?|odt|rtf|pages|txt|md)$/, 'bg-sky-500/20 text-sky-700 dark:text-sky-300'],
	[/^(xlsx?|ods|csv|tsv|numbers)$/, 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300'],
	[/^(pptx?|odp|key)$/, 'bg-orange-500/20 text-orange-700 dark:text-orange-300'],
	[/^(zip|rar|7z|tar|gz|tgz|xz|bz2)$/, 'bg-amber-500/20 text-amber-700 dark:text-amber-300'],
	[/^(mp3|m4a|ogg|opus|wav|flac|aac)$/, 'bg-violet-500/20 text-violet-700 dark:text-violet-300']
];

export function fileKind(filename: string): { label: string; color: string } {
	const ending = /\.([a-z0-9]{1,8})$/i.exec(filename)?.[1].toLowerCase() ?? '';
	return {
		label: ending && ending.length <= 4 ? ending.toUpperCase() : 'FILE',
		color: KINDS.find(([test]) => test.test(ending))?.[1] ?? 'bg-muted text-muted-foreground'
	};
}
