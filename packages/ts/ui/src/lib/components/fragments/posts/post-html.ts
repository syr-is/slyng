import { normalizeTag, TAG_IN_TEXT } from '@slyng/types';
import { proxied } from '@slyng/app-core/utils/proxy';
import createDOMPurify from 'dompurify';
import { marked } from 'marked';

/** A mention to put in place of `el`, which shows what was written until then. */
export interface MentionSpot {
	el: HTMLElement;
	did: string;
	/** With the @, as it was written. */
	label: string;
	href: string;
}

export interface PostNodes {
	nodes: DocumentFragment;
	mentions: MentionSpot[];
}

const MEDIA = new Set(['IMG', 'VIDEO', 'AUDIO', 'SOURCE']);
const PROFILE = /\/u\/(did(?::|%3A)[^/?#\s]+)$/i;
const PROFILE_LINK = /(?<!!)\[(@(?:\\.|[^\]\\])*)\]\((https?:\/\/[^\s()]+\/u\/did(?::|%3A)[^\s()?#/]+)\)/gi;
const ADDRESS = /\bhttps?:\/\/[^\s<>"]+[^\s<>".,;:!?'’)\]]/gi;

let purifier: ReturnType<typeof createDOMPurify> | null = null;
/** One of our own, so that its hook is for posts only. */
function purify() {
	if (purifier) return purifier;
	purifier = createDOMPurify(window);
	purifier.addHook('afterSanitizeAttributes', (el) => {
		// Nobody's address goes to another site just for reading.
		if (MEDIA.has(el.tagName)) {
			const src = el.getAttribute('src');
			if (src) el.setAttribute('src', proxied(src));
			if (el.tagName === 'IMG') {
				el.setAttribute('loading', 'lazy');
				// For the viewer, which asks the proxy itself.
				if (src) el.setAttribute('data-url', src);
			}
			else if (el.tagName !== 'SOURCE') el.setAttribute('controls', '');
		}
		if (el.tagName === 'A') outward(el);
	});
	return purifier;
}

function outward(el: Element): void {
	el.setAttribute('target', '_blank');
	el.setAttribute('rel', 'noopener noreferrer nofollow');
}

/**
 * The text of a post, from anyone and any site, as safe elements. Nothing in it
 * can look like a part of the app: no styles, classes, IDs or form fields.
 */
export function renderPost(text: string, type: 'markdown' | 'html' = 'markdown'): PostNodes {
	const html = type === 'html' ? text : (marked.parse(text, { async: false }) as string);
	const nodes = purify().sanitize(html, {
		RETURN_DOM_FRAGMENT: true,
		USE_PROFILES: { html: true },
		ALLOW_DATA_ATTR: false,
		ALLOW_ARIA_ATTR: false,
		FORBID_TAGS: ['style', 'form', 'input', 'button', 'textarea', 'select', 'option', 'dialog', 'map', 'track'],
		FORBID_ATTR: [
			...['style', 'class', 'id', 'name', 'role', 'tabindex', 'contenteditable', 'popover'],
			...['srcset', 'poster', 'background', 'autoplay', 'usemap', 'ping']
		]
	});
	const mentions = [...nodes.querySelectorAll('a')].flatMap((a) => asMention(a) ?? []);
	linkTags(nodes);
	return { nodes, mentions };
}

/** A description: as it was typed, with links, mentions and hashtags, and no Markdown. */
export function renderPlain(text: string): PostNodes {
	const nodes = document.createDocumentFragment();
	const mentions: MentionSpot[] = [];
	let at = 0;
	for (const found of text.matchAll(PROFILE_LINK)) {
		linkAddresses(nodes, text.slice(at, found.index));
		const a = link(found[2], found[1].replace(/\\(.)/g, '$1'));
		nodes.append(a);
		const mention = asMention(a);
		if (mention) mentions.push(mention);
		at = found.index + found[0].length;
	}
	linkAddresses(nodes, text.slice(at));
	linkTags(nodes);
	return { nodes, mentions };
}

function link(href: string, label: string): HTMLAnchorElement {
	const a = document.createElement('a');
	a.setAttribute('href', href);
	a.textContent = label;
	outward(a);
	return a;
}

function linkAddresses(into: DocumentFragment, text: string): void {
	let at = 0;
	for (const { 0: address, index } of text.matchAll(ADDRESS)) {
		into.append(text.slice(at, index), link(address, address));
		at = index + address.length;
	}
	into.append(text.slice(at));
}

/** A link to a profile whose text starts with an @. */
function asMention(a: HTMLAnchorElement): MentionSpot | null {
	const href = a.getAttribute('href') ?? '';
	const label = a.textContent ?? '';
	const param = /^https?:/i.test(href) && label.startsWith('@') && href.match(PROFILE)?.[1];
	if (!param) return null;
	try {
		const did = decodeURIComponent(param);
		const el = document.createElement('span');
		el.textContent = label;
		a.replaceWith(el);
		return { el, did, label, href };
	} catch {
		return null;
	}
}

/** Hashtags become links, but not in code and in what is a link already. */
function linkTags(nodes: DocumentFragment): void {
	const walker = document.createTreeWalker(nodes, NodeFilter.SHOW_TEXT);
	const texts: Text[] = [];
	while (walker.nextNode()) {
		const text = walker.currentNode as Text;
		if (!text.parentElement?.closest('a, code, pre')) texts.push(text);
	}
	for (const node of texts) {
		const text = node.data;
		const parts: (string | HTMLAnchorElement)[] = [];
		let at = 0;
		for (const { 0: written, 1: name, index } of text.matchAll(TAG_IN_TEXT)) {
			const tag = normalizeTag(name);
			if (!tag) continue;
			const a = document.createElement('a');
			a.setAttribute('href', `/tags/${encodeURIComponent(tag)}`);
			a.textContent = written;
			parts.push(text.slice(at, index), a);
			at = index + written.length;
		}
		if (at) node.replaceWith(...parts, text.slice(at));
	}
}

export interface PostGist {
	/** The address of its first picture, as it was written. */
	cover: string | null;
	/** How it begins, without headings, code and tables. */
	opening: string;
	/** How many characters there are to read. */
	length: number;
	minutes: number;
	/** Nothing but one or two lines of words, which can be set large. */
	brief: boolean;
}

/** What a list needs to know of a post before showing it. */
export function gistOf(text: string, type: 'markdown' | 'html' | 'plain' = 'markdown'): PostGist {
	const { nodes } = type === 'plain' ? renderPlain(text) : renderPost(text, type);
	const all = nodes.textContent?.trim() ?? '';
	const words = all.split(/\s+/).filter(Boolean).length;
	const cover = nodes.querySelector('img[data-url]')?.getAttribute('data-url') ?? null;
	const special = 'img, video, audio, h1, h2, h3, h4, h5, h6, pre, table, ul, ol, blockquote, hr';
	const brief =
		all.length > 0 &&
		all.length <= 120 &&
		all.split('\n').length <= 3 &&
		!nodes.querySelector(special);
	for (const el of nodes.querySelectorAll('h1, h2, h3, h4, h5, h6, pre, table')) el.remove();
	const opening = (nodes.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 400);
	return { cover, opening, length: all.length, minutes: Math.max(1, Math.round(words / 220)), brief };
}
