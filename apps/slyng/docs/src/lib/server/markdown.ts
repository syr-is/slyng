import MarkdownIt from 'markdown-it';
import anchor from 'markdown-it-anchor';
import container from 'markdown-it-container';
import { createHighlighter } from 'shiki';

export interface Heading {
	id: string;
	text: string;
	level: number;
}

const LANGUAGES = [
	'bash',
	'css',
	'diff',
	'dockerfile',
	'html',
	'ini',
	'javascript',
	'json',
	'proto',
	'python',
	'rust',
	'sql',
	'svelte',
	'typescript',
	'yaml'
];
const highlighter = await createHighlighter({
	themes: ['github-light', 'github-dark'],
	langs: LANGUAGES
});

/** `::: planned 1.4` and friends, with what they are called on the page. */
export const BOXES = {
	note: () => 'Good to know',
	warning: () => 'Careful',
	planned: (since: string) => `Planned for ${since || 'a later release'}, may change`,
	draft: () => 'Draft, not scheduled'
};

export const slugify = (text: string) =>
	text
		.toLowerCase()
		.replace(/[^\p{L}\p{N}\s_-]/gu, '')
		.trim()
		.replace(/\s+/g, '-');

const md = new MarkdownIt({ html: false, linkify: false, typographer: false });
const escape = md.utils.escapeHtml;

md.use(anchor, {
	level: [2, 3, 4],
	slugify,
	permalink: anchor.permalink.headerLink({ safariReaderFix: true })
});

for (const [name, title] of Object.entries(BOXES)) {
	md.use(container, name, {
		render(tokens: { nesting: number; info: string }[], at: number) {
			if (tokens[at].nesting < 0) return '</div></aside>\n';
			const label = title(tokens[at].info.trim().slice(name.length).trim());
			return `<aside class="box ${name}"><p class="box-title">${escape(label)}</p><div>\n`;
		}
	});
}

md.renderer.rules.fence = (tokens, at) => {
	const { content, info } = tokens[at];
	const [language = '', ...rest] = info.trim().split(/\s+/);
	if (language === 'mermaid') {
		return `<div class="diagram"><pre class="mermaid">${escape(content)}</pre></div>\n`;
	}
	const file = rest.find((word) => word.startsWith('file='))?.slice(5);
	const known = highlighter.getLoadedLanguages().includes(language);
	const code = highlighter.codeToHtml(content.trimEnd(), {
		lang: known ? language : 'text',
		themes: { light: 'github-light', dark: 'github-dark' },
		defaultColor: false
	});
	const caption = file ? `<span class="file">${escape(file)}</span>` : '';
	return `<div class="code">${caption}<button type="button" class="copy" data-copy>Copy</button>${code}</div>\n`;
};
md.renderer.rules.table_open = () => '<div class="table"><table>\n';
md.renderer.rules.table_close = () => '</table></div>\n';

export function render(body: string): { html: string; headings: Heading[] } {
	const tokens = md.parse(body, {});
	const headings = tokens.flatMap((token, i) => {
		const level = Number(token.tag.slice(1));
		if (token.type !== 'heading_open' || level > 3) return [];
		const text = (tokens[i + 1].children ?? [])
			.filter((t) => t.type === 'text' || t.type === 'code_inline')
			.map((t) => t.content)
			.join('');
		return [{ id: String(token.attrGet('id')), text, level }];
	});
	return { html: md.renderer.render(tokens, md.options, {}), headings };
}
