/** Links in the text of a message. The app and the previews read them the same way. */

export interface TextLink {
	start: number;
	end: number;
	url: string;
	/** The text of `[text](address)`, if it isn't just the address again. Still Markdown. */
	label?: string;
}

// An address may have brackets in it, if each one is closed.
const ADDRESS = String.raw`https?:\/\/(?:[^\s<>()]|\([^\s<>()]*\))+`;
const LINK_RE = new RegExp(
	[
		// Code stays as it is.
		'(?<code>(?<ticks>`+)(?!`)[^\\n]*?(?<!`)\\k<ticks>(?!`))',
		// The text may have brackets too, as the address it repeats can.
		String.raw`(?<!\\)\[(?<label>(?:\\.|[^\[\]\\\n]|\[[^\[\]\n]*\])+)\]\((?<url>${ADDRESS})(?:[ \t]+"[^"\n]*")?\)`,
		String.raw`(?<bare>https?:\/\/[^\s<>]+)`
	].join('|'),
	'gi'
);

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>' };

/** The editor writes `_` as `\_` and `&` as `&amp;`, also in an address. */
const unescape = (text: string) =>
	text.replace(/\\([!-/:-@[-`{-~])|&(?:amp|lt|gt);/g, (all, char) => char ?? ENTITIES[all]);

/** Without what ends the sentence, or a bracket that was opened before the address. */
function trim(address: string): string {
	let url = address.replace(/(\]\(|&[lg]t;).*$/, '');
	for (;;) {
		const last = url.at(-1);
		if (!last) return url;
		if (/[.,;:!?'"*~\]`\\]/.test(last)) url = url.slice(0, -1);
		else if (last === ')' && url.split(')').length > url.split('(').length) url = url.slice(0, -1);
		else return url;
	}
}

function works(url: string): boolean {
	try {
		return !!new URL(url).host;
	} catch {
		return false;
	}
}

export function findLinks(text: string): TextLink[] {
	const links: TextLink[] = [];
	for (const match of text.matchAll(LINK_RE)) {
		const { label, url, bare } = match.groups ?? {};
		const start = match.index;
		if (bare) {
			const address = trim(bare);
			const url = unescape(address);
			if (works(url)) links.push({ start, end: start + address.length, url });
		} else if (url) {
			const address = unescape(url);
			if (!works(address)) continue;
			const link: TextLink = { start, end: start + match[0].length, url: address };
			if (unescape(label) !== address) link.label = label;
			links.push(link);
		}
	}
	return links;
}

/** `[address](address)`, which is what an editor makes of a pasted address, as just the address. */
export function plainLinks(text: string): string {
	let out = '';
	let from = 0;
	for (const { start, end, url, label } of findLinks(text)) {
		out += text.slice(from, start) + (label === undefined ? url : text.slice(start, end));
		from = end;
	}
	return out + text.slice(from);
}
