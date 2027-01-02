import { describe, expect, it } from 'vitest';
import { findLinks, plainLinks } from './links.js';

const INVITE = 'https://app.slyng.gg/invite/hjRQRySB';
const urls = (text: string) => findLinks(text).map(({ url }) => url);

describe('links in a message', () => {
	it('reads a pasted address once', () => {
		const text = `hi [${INVITE}](${INVITE})`;
		expect(findLinks(text)).toEqual([{ start: 3, end: text.length, url: INVITE }]);
		expect(plainLinks(text)).toBe(`hi ${INVITE}`);
	});

	it('keeps the text of a link, and the address it really goes to', () => {
		const text = `[https://bank.example](${INVITE}) and [**here**](https://a.example "Title")`;
		expect(findLinks(text)).toMatchObject([
			{ url: INVITE, label: 'https://bank.example' },
			{ url: 'https://a.example', label: '**here**' }
		]);
		expect(plainLinks(text)).toBe(text);
	});

	it('leaves out what ends a sentence', () => {
		expect(urls('See https://a.example/b. Or (https://b.example/c), https://c.example!')).toEqual([
			'https://a.example/b',
			'https://b.example/c',
			'https://c.example'
		]);
		expect(urls('**https://a.example**')).toEqual(['https://a.example']);
	});

	it('keeps brackets that belong to the address', () => {
		const wiki = 'https://en.wikipedia.org/wiki/Slack_(software)';
		expect(urls(wiki)).toEqual([wiki]);
		expect(urls(`(${wiki})`)).toEqual([wiki]);
		expect(plainLinks(`[${wiki}](${wiki})`)).toBe(wiki);
		const list = 'https://a.example/?a[]=1';
		expect(plainLinks(`[${list}](${list})`)).toBe(list);
	});

	it('reads what the editor escaped', () => {
		const address = 'https://a.example/x_y_z?a=1&b=2';
		const escaped = String.raw`https://a.example/x\_y\_z?a=1&amp;b=2`;
		expect(plainLinks(`hi [${escaped}](${address})`)).toBe(`hi ${address}`);
		expect(plainLinks(`hi ${escaped} there`)).toBe(`hi ${address} there`);
		expect(urls(String.raw`\*\*https://a.example\*\* &lt;https://b.example&gt;`)).toEqual([
			'https://a.example',
			'https://b.example'
		]);
	});

	it('only takes http and https, and nothing in code', () => {
		expect(
			urls('[a](javascript:alert(1)) [b](/channels) [c](mailto:a@b.example) https://')
		).toEqual([]);
		const code = `\`[${INVITE}](${INVITE})\` and \`\`${INVITE}\`\``;
		expect(urls(code)).toEqual([]);
		expect(plainLinks(code)).toBe(code);
	});

	it('is quick with text made to be slow', () => {
		const start = performance.now();
		for (const part of ['[', '`', '[a](https://a', '\\[', 'https://a(', '[a[b]', ')'])
			findLinks(part.repeat(4000 / part.length));
		findLinks(`https://a${')'.repeat(4000)}`);
		expect(performance.now() - start).toBeLessThan(1000);
	});
});
