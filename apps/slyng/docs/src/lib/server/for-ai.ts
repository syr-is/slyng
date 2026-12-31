/** The same pages as plain Markdown, for tools that read rather than look. */
import { BOXES } from './markdown';
import { futureNote, pages, RELEASE, SECTIONS, SITE, type Page } from './pages';

export const urlOf = (page: Page) => `${SITE}/${page.slug}`;
export const markdownUrlOf = (page: Page) => `${SITE}/${page.slug || 'index'}.md`;

/** Runs `change` on everything that isn't a code block. */
const outsideCode = (text: string, change: (text: string) => string) =>
	text
		.split(/(^```[\s\S]*?^```$)/m)
		.map((part, i) => (i % 2 ? part : change(part)))
		.join('');

const known = new Set(pages.map((p) => `/${p.slug}`));

function plain(body: string): string {
	return outsideCode(body, (text) =>
		text
			.replace(/^::: *(\w+) *(.*)$/gm, (line, name: keyof typeof BOXES, rest: string) =>
				name in BOXES ? `**${BOXES[name](rest)}:**` : line
			)
			.replace(/^::: *$/gm, '')
			.replace(/\]\((\/[^)#\s]*)(#[^)\s]*)?\)/g, (_, path: string, hash = '') =>
				known.has(path)
					? `](${SITE}${path === '/' ? '/index' : path}.md${hash})`
					: `](${SITE}${path}${hash})`
			)
	);
}

const statusOf = (page: Page) =>
	futureNote(page)
		? `**${futureNote(page)}. This does not work in Slyng ${RELEASE}. Don't present it as something people can use today.**`
		: `Available since Slyng ${page.since}.`;

export function toMarkdown(page: Page): string {
	return [
		`# ${page.title}`,
		`> ${page.description}`,
		`Status: ${statusOf(page)}${page.spec ? ` Specification version ${page.spec}.` : ''}`,
		`Source: ${urlOf(page)}`,
		plain(page.body)
	].join('\n\n');
}

const line = (page: Page) =>
	`- [${page.title}](${markdownUrlOf(page)}): ${page.description}${
		futureNote(page) ? ` (${futureNote(page)}, not usable yet)` : ''
	}`;

const INTRO = `# Slyng

> Slyng is an open source chat app for communities that anyone can host: servers, channels, encrypted direct messages, voice and video calls, and bots. People sign in with a portable identity (did:syr) that belongs to them and not to a server.

These docs describe Slyng ${RELEASE}.

- Every page has a status. Pages marked "Planned" describe designs that aren't built yet and may change. Pages marked "Draft" describe ideas that no release is planned for. Never tell someone a planned or draft feature works today.
- Every page is also Markdown: add \`.md\` to its address, or send \`Accept: text/markdown\`.
- Everything in one file: ${SITE}/llms-full.txt. By section: ${SECTIONS.map((s) => `${SITE}/llms/${s.id}.txt`).join(', ')}.
- For machines: [HTTP API](${SITE}/openapi.json), [bot gRPC API](${SITE}/bot.proto).
- Source code: https://github.com/syr-is/slyng (AGPL-3.0; the bot library and bot.proto are MIT).`;

/** Details that a short answer rarely needs. */
const OPTIONAL = ['reference', 'roadmap'];

export function llmsIndex(): string {
	const list = (id: string) => pages.filter((p) => p.section === id).map(line);
	const main = SECTIONS.filter((s) => !OPTIONAL.includes(s.id));
	return [
		INTRO,
		...main.map((s) => `## ${s.title}\n\n${list(s.id).join('\n')}`),
		`## Optional\n\n${OPTIONAL.flatMap(list).join('\n')}`
	].join('\n\n');
}

export function bundle(section?: string): string {
	const chosen = pages.filter((p) => !section || p.section === section);
	return [INTRO, ...chosen.map(toMarkdown)].join('\n\n---\n\n');
}
