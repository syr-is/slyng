/** Every page of the docs: read from `content/`, checked, and in order. */
import { parse } from 'yaml';
import { z } from 'zod';
import { version } from '../../../../../../package.json';

export const SITE = 'https://docs.slyng.gg';
/** The release these docs are about. */
export const RELEASE = version.split('.').slice(0, 2).join('.');

export const SECTIONS = [
	{ id: 'start', title: 'Start' },
	{ id: 'identity', title: 'Identity' },
	{ id: 'using', title: 'Using Slyng' },
	{ id: 'bots', title: 'Bots' },
	{ id: 'hosting', title: 'Self-hosting' },
	{ id: 'specs', title: 'Specifications' },
	{ id: 'reference', title: 'Reference' },
	{ id: 'roadmap', title: 'Roadmap' }
] as const;

const FrontMatter = z.strictObject({
	title: z.string().min(2).max(70),
	/** One sentence. Search results and AI tools choose pages by it. */
	description: z.string().min(30).max(220),
	/** `planned` pages describe something that can't be used yet, `draft` pages an idea without a date. */
	status: z.enum(['available', 'planned', 'draft']),
	/** The release it came with, or is planned for. Drafts have none. */
	since: z
		.string()
		.regex(/^\d+\.\d+$/)
		.optional(),
	/** Place in its section, from the top. */
	order: z.number().int(),
	/** Only for specifications: the version of the text. */
	spec: z
		.string()
		.regex(/^\d+\.\d+$/)
		.optional()
});

export interface Page extends z.infer<typeof FrontMatter> {
	/** `bots/quick-start`, or nothing for the front page. */
	slug: string;
	section: string;
	/** Markdown without the front matter. */
	body: string;
}

export function readPage(path: string, raw: string): Page {
	const slug = path
		.replace(/^.*?\/content\//, '')
		.replace(/\.md$/, '')
		.replace(/(^|\/)index$/, '');
	const [, front, body] = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(raw) ?? [];
	if (!front) throw new Error(`${path} has no front matter`);
	const checked = FrontMatter.safeParse(parse(front));
	if (!checked.success) throw new Error(`${path}: ${z.prettifyError(checked.error)}`);
	const section = slug.split('/')[0];
	if (slug && !SECTIONS.some((s) => s.id === section)) {
		throw new Error(`${path} is in no known section`);
	}
	if (/^# /m.test(body.replace(/^```[\s\S]*?^```/gm, ''))) {
		throw new Error(`${path} has a "# " heading, but the title is one already`);
	}
	const { status, since } = checked.data;
	if ((status === 'draft') !== !since) {
		throw new Error(`${path} is ${status}: drafts have no "since", and all others need one`);
	}
	if (since) {
		const newer = Number(since.split('.')[1]) > Number(RELEASE.split('.')[1]);
		if ((status === 'planned') !== newer) {
			throw new Error(`${path} is ${status} since ${since}, but this is ${RELEASE}`);
		}
	}
	return { ...checked.data, slug, section, body: body.trim() };
}

const files = import.meta.glob<string>('/content/**/*.md', {
	query: '?raw',
	import: 'default',
	eager: true
});

const place = (page: Page) => SECTIONS.findIndex((s) => s.id === page.section);

export const pages: Page[] = Object.entries(files)
	.map(([path, raw]) => readPage(path, raw))
	.sort(
		(a, b) =>
			place(a) - place(b) ||
			Number(b.slug === b.section) - Number(a.slug === a.section) ||
			a.order - b.order ||
			a.title.localeCompare(b.title)
	);

export const findPage = (slug: string) => pages.find((p) => p.slug === slug);

export const DRAFT_NOTE = 'Draft, not scheduled';
/** What to say about a page that describes something nobody can use yet. */
export const futureNote = ({ status, since }: Pick<Page, 'status' | 'since'>) =>
	status === 'draft'
		? DRAFT_NOTE
		: status === 'planned'
			? `Planned for ${since}, may change`
			: null;
