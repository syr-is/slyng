// From a blog post to one of pictures: what it says as plain text, and what it shows.
import { MAX_DESCRIPTION } from '@slyng/types';
import { marked, type Token } from 'marked';

const SIGNS: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' };

function plain(tokens: Token[] | undefined): string {
	return (tokens ?? [])
		.map((token) => {
			if (token.type === 'image' || token.type === 'html') return '';
			if (token.type === 'br') return '\n';
			// A mention is a link, and captions know these.
			if (token.type === 'link' && token.text.startsWith('@')) return token.raw;
			if (token.type === 'escape') return token.text;
			if ('tokens' in token && token.tokens) return plain(token.tokens);
			return 'text' in token ? String(token.text) : '';
		})
		.join('');
}

function block(token: Token): string {
	if (token.type === 'space' || token.type === 'hr') return '';
	if (token.type === 'list') {
		return token.items.map((item: { tokens: Token[] }) => `• ${item.tokens.map(block).join('\n')}`).join('\n');
	}
	if (token.type === 'blockquote') return (token.tokens ?? []).map(block).join('\n');
	return plain([token]).trim();
}

export const captionOf = (markdown: string): string =>
	marked
		.lexer(markdown)
		.map(block)
		.filter(Boolean)
		.join('\n\n')
		.replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, sign) => SIGNS[sign])
		.trim()
		.slice(0, MAX_DESCRIPTION);

export function picturesIn(markdown: string): string[] {
	const urls: string[] = [];
	marked.walkTokens(marked.lexer(markdown), (token) => {
		if (token.type === 'image' && token.href && !urls.includes(token.href)) urls.push(token.href);
	});
	return urls;
}
