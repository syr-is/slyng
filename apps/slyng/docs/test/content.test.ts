import { existsSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { bundle, llmsIndex, toMarkdown } from '../src/lib/server/for-ai';
import { render } from '../src/lib/server/markdown';
import { pages, readPage, RELEASE } from '../src/lib/server/pages';

const here = path.resolve(import.meta.dirname, '..');
const anchors = new Map(
	pages.map((p) => [
		`/${p.slug}`,
		new Set([...render(p.body).html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]))
	])
);
/** Made from the pages or during the build, so not in `static/`. */
const GENERATED = /^\/(llms(-full)?\.txt|llms\/\w+\.txt|openapi\.json|bot\.proto|sitemap\.xml)$/;
const blocks = (body: string) =>
	[...body.matchAll(/^```(\S*)(.*)\n([\s\S]*?)^```$/gm)].map(([, language, info, code]) => ({
		language,
		info,
		code
	}));

describe.each(pages.map((p) => [p.slug || 'index', p] as const))('%s', (_, page) => {
	const prose = page.body.replace(/^```[\s\S]*?^```$/gm, '');

	it('links to things that exist', () => {
		const broken = [...prose.matchAll(/\]\(([^)\s]+)\)/g)]
			.map(([, target]) => target)
			.filter((target) => {
				if (/^https:\/\//.test(target)) return false;
				const [file, hash] = target.split('#');
				if (file && !file.startsWith('/')) return true;
				const found = anchors.get(file || `/${page.slug}`);
				if (!found) return !GENERATED.test(file) && !existsSync(path.join(here, 'static', file));
				return !!hash && !found.has(hash);
			});
		expect(broken).toEqual([]);
	});

	it('closes its boxes and says what language its code is in', () => {
		const marks = [...prose.matchAll(/^::: *(.*)$/gm)].map(([, name]) => name);
		marks.forEach((name, i) =>
			expect(name).toMatch(i % 2 ? /^$/ : /^(note|warning|draft|planned 1\.\d+)$/)
		);
		expect(marks.length % 2).toBe(0);
		expect(blocks(page.body).filter((b) => !b.language)).toEqual([]);
		expect(
			blocks(page.body).filter((b) => b.language === 'typescript' && /file=\S+\.m?js/.test(b.info))
		).toEqual([]);
	});

	it.each(['planned', 'draft'] as const)('links to %s pages only with that word', (status) => {
		if (page.status !== 'available') return;
		const word = new RegExp(`\\b${status}`, 'i');
		// A box or a paragraph, list entry or table row is what people read at once.
		const parts = prose.split(/\n\n|\n(?=[-|]|\d+\. )/);
		let inBox = false;
		let heading = '';
		const silent = parts.filter((part) => {
			if (/^#+ /.test(part)) heading = part;
			if (new RegExp(`^::: ${status}`, 'm').test(part)) inBox = true;
			const covered = inBox || word.test(part) || word.test(heading);
			if (/^:::$/m.test(part)) inBox = false;
			return (
				!covered &&
				[...part.matchAll(/\]\((\/[^)#]*)/g)].some(
					([, to]) => pages.find((p) => `/${p.slug}` === to)?.status === status
				)
			);
		});
		expect(silent).toEqual([]);
	});

	it('is honest in Markdown too', () => {
		const text = toMarkdown(page);
		expect(text).toContain(`Source: https://docs.slyng.gg/${page.slug}`);
		if (page.status !== 'available') expect(text).toContain(`does not work in Slyng ${RELEASE}`);
	});
});

it('has code samples that fit the bot library', { timeout: 60_000 }, () => {
	const bot = path.resolve(here, '../../../packages/ts/bot');
	const samples = new Map<string, string>();
	for (const page of pages.filter((p) => p.status === 'available')) {
		blocks(page.body)
			.filter((b) => b.language === 'typescript' && b.code.includes("'@slyng/bot"))
			.forEach((b, i) =>
				samples.set(
					path.join(bot, 'src', `docs__${page.slug.replaceAll('/', '_')}_${i}.ts`),
					b.code
				)
			);
	}
	const options: ts.CompilerOptions = {
		module: ts.ModuleKind.ESNext,
		moduleResolution: ts.ModuleResolutionKind.Bundler,
		target: ts.ScriptTarget.ES2023,
		strict: true,
		noEmit: true,
		skipLibCheck: true,
		types: ['node'],
		typeRoots: [path.join(here, 'node_modules/@types')],
		baseUrl: bot,
		paths: { '@slyng/bot': ['src/index.ts'], '@slyng/bot/voice': ['src/voice/index.ts'] }
	};
	const host = ts.createCompilerHost(options);
	const { readFile, fileExists, getSourceFile } = host;
	host.readFile = (file) => samples.get(file) ?? readFile(file);
	host.fileExists = (file) => samples.has(file) || fileExists(file);
	host.getSourceFile = (file, ...rest) =>
		samples.has(file)
			? ts.createSourceFile(file, samples.get(file)!, ts.ScriptTarget.ES2023)
			: getSourceFile(file, ...rest);
	const program = ts.createProgram([...samples.keys()], options, host);
	const problems = [...samples.keys()].flatMap((file) =>
		ts
			.getPreEmitDiagnostics(program, program.getSourceFile(file))
			.map((d) => `${path.basename(file)}: ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`)
	);
	expect(problems).toEqual([]);
});

describe('the files for AI tools', () => {
	it('list every page once, and mark what is planned or a draft', () => {
		const index = llmsIndex();
		for (const page of pages.filter((p) => p.slug)) {
			const lines = index.split('\n').filter((l) => l.includes(`docs.slyng.gg/${page.slug}.md)`));
			expect(lines, page.slug).toHaveLength(1);
			expect(lines[0].includes('not usable yet'), page.slug).toBe(page.status !== 'available');
		}
		expect(index.startsWith('# Slyng\n\n> ')).toBe(true);
		expect(bundle()).toContain('Never tell someone a planned or draft feature works today');
	});
});

describe('front matter', () => {
	const front = (more = '') =>
		`---\ntitle: Test\ndescription: Long enough to say what is on the page.\nstatus: available\nsince: "1.0"\norder: 1\n${more}---\n\nText\n`;

	it('is required, and has to fit the release', () => {
		expect(readPage('/content/bots/index.md', front()).slug).toBe('bots');
		expect(() => readPage('/content/bots/a.md', 'Text')).toThrow('no front matter');
		expect(() => readPage('/content/other/a.md', front())).toThrow('no known section');
		expect(() => readPage('/content/bots/a.md', front('extra: 1\n'))).toThrow('extra');
		expect(() => readPage('/content/bots/a.md', front().replace('"1.0"', '"1.9"'))).toThrow(
			'since 1.9'
		);
		expect(() => readPage('/content/bots/a.md', front().replace('available', 'draft'))).toThrow(
			'drafts have no'
		);
		expect(() => readPage('/content/bots/a.md', front().replace('Text', '# Text'))).toThrow(
			'heading'
		);
	});
});
