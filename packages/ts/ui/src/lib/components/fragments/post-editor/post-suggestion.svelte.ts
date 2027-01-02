// People after an `@` and hashtags after a `#` in the post editor. Someone who is
// picked becomes a link to their profile, which every site can show.
import { Extension, type Editor } from '@tiptap/core';
import { PluginKey } from '@tiptap/pm/state';
import Suggestion from '@tiptap/suggestion';
import { mentionLink } from '@slyng/types';
import { suggest, type Suggestion as Item } from '../posts/people';

class PostSuggestionController {
	items = $state.raw<Item[]>([]);
	index = $state(0);
	rect = $state.raw<DOMRect | null>(null);
	#pick: ((item: Item) => void) | null = null;

	show(items: Item[], pick: (item: Item) => void, rect: DOMRect | null): void {
		this.items = items;
		this.index = Math.min(this.index, Math.max(0, items.length - 1));
		this.rect = rect;
		this.#pick = pick;
	}

	close(): void {
		this.items = [];
		this.index = 0;
		this.rect = null;
		this.#pick = null;
	}

	pick(item: Item): void {
		this.#pick?.(item);
	}

	/** Whether the key was for the list, and not for the editor. */
	onKeyDown({ key }: KeyboardEvent): boolean {
		const { length } = this.items;
		if (!length) return false;
		if (key === 'ArrowDown') this.index = (this.index + 1) % length;
		else if (key === 'ArrowUp') this.index = (this.index - 1 + length) % length;
		else if (key === 'Enter' || key === 'Tab') this.pick(this.items[this.index]);
		else if (key === 'Escape') this.close();
		else return false;
		return true;
	}
}

export const postSuggestion = new PostSuggestionController();

function insert(editor: Editor, sign: string, item: Item): void {
	// From the text as it is now: the range that comes along can be an older one.
	const { $from } = editor.state.selection;
	const before = $from.parent.textBetween(
		Math.max(0, $from.parentOffset - 100),
		$from.parentOffset,
		'\n',
		'￼'
	);
	const typed = before.slice(before.lastIndexOf(sign));
	const range = { from: $from.pos - typed.length, to: $from.pos };
	if (item.kind === 'tag') {
		editor.chain().focus().insertContentAt(range, `#${item.tag} `).run();
		return;
	}
	const href = mentionLink('', item.did, item.site).slice('[@]('.length, -1);
	editor
		.chain()
		.focus()
		.insertContentAt(range, [
			{ type: 'text', text: `@${item.name}`, marks: [{ type: 'link', attrs: { href } }] },
			{ type: 'text', text: ' ' }
		])
		.unsetMark('link')
		.run();
}

const after = (sign: '@' | '#') =>
	Extension.create({
		name: sign === '@' ? 'postPeople' : 'postTags',
		addProseMirrorPlugins() {
			return [
				Suggestion<Item>({
					editor: this.editor,
					pluginKey: new PluginKey(this.name),
					char: sign,
					allow: ({ editor }) => !editor.isActive('codeBlock') && !editor.isActive('code'),
					items: ({ query }) => (sign === '#' && !query ? [] : suggest(sign, query)),
					command: ({ editor, props }) => insert(editor, sign, props),
					render: () => ({
						onStart: (p) => postSuggestion.show(p.items, p.command, p.clientRect?.() ?? null),
						onUpdate: (p) => postSuggestion.show(p.items, p.command, p.clientRect?.() ?? null),
						onKeyDown: (p) => postSuggestion.onKeyDown(p.event),
						onExit: () => postSuggestion.close()
					})
				})
			];
		}
	});

export const PostSuggestions = [after('@'), after('#')];
