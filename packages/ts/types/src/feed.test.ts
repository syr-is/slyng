import { expect, it } from 'vitest';
import { mentionLink, mentionsIn, tagsIn } from './feed';

it('finds hashtags in text, and not in code, links or addresses', () => {
	expect(tagsIn('#Café and (#two_2), #CAFÉ again. #日本 #123 a#b ##x &#39;')).toEqual([
		'café',
		'two_2',
		'日本'
	]);
	expect(tagsIn('# Title\n`#no` [#no](https://a.example/#no) https://a.example/#no #yes')).toEqual([
		'yes'
	]);
	expect(tagsIn('```\n#no\n```\n#yes\n\n```\n#no, and no end')).toEqual(['yes']);
	expect(tagsIn(Array.from({ length: 20 }, (_, i) => `#t${i}`).join(' '))).toHaveLength(10);
	expect(tagsIn(`#${'a'.repeat(51)}`)).toEqual([]);
});

it('reads back the mentions it writes, whatever the name', () => {
	const dids = ['did:syr:zQmA', 'did:syr:zQmB'];
	const text = `Hi ${mentionLink('a [b] \\', dids[0], 'https://x.example/')} and ${mentionLink('B', dids[1], 'https://y.example')}`;
	expect(mentionsIn(text)).toEqual(dids);
	expect(mentionsIn(`\`${text}\``)).toEqual([]);
	expect(mentionsIn('[B](https://y.example/u/did%3Asyr%3AzQmB)')).toEqual([]);
	expect(tagsIn(mentionLink('#one', dids[0], 'https://x.example'))).toEqual([]);
});

it('reads hashtags as an editor writes them', () => {
	expect(tagsIn('\\#one #two\\_three')).toEqual(['one', 'two_three']);
});

it('is done quickly with a post that is made to be slow', () => {
	const unit = ['[', '[@', '[](', '[@](', '[@a](/u/did:', '[](a "', '`', '``a`', '```\n', '\\[', '#a'];
	for (const part of unit) {
		const text = part.repeat(2_000_000 / part.length);
		const before = performance.now();
		tagsIn(text);
		mentionsIn(text);
		expect(performance.now() - before, part).toBeLessThan(1500);
	}
});
