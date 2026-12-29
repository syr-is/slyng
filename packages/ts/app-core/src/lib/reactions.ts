import { idpJson } from './idp-fetch.js';
import { applyOwnReaction, getMessages } from './stores/messages.svelte';
import { composerEmojiList } from './stores/usable-emojis.svelte';

/**
 * Add your reaction to a chat message, or take it back if it's already there.
 * `picked` is what the emoji picker hands over (a glyph, `:code:` or
 * `::code::`) or the value of a reaction already on the message.
 *
 * The change is applied here once the server accepts it, since the live event
 * can miss a page that has only just loaded. When the event does arrive too,
 * the store sees the reaction is already yours and leaves the count alone.
 */
export async function toggleReaction(
	channelId: string,
	messageId: string,
	picked: string
): Promise<void> {
	const value = picked.replace(/^:{1,2}([\w~+-]+):{1,2}$/, '$1');
	const existing = getMessages()
		.find(messageId)
		?.reactions?.find((r) => r.value === value);
	const path = `/channels/${encodeURIComponent(channelId)}/messages/${encodeURIComponent(messageId)}/reactions`;

	if (existing?.me) {
		await idpJson(path, { method: 'DELETE', body: JSON.stringify({ value }) });
		applyOwnReaction(channelId, messageId, { value }, false);
		return;
	}

	let kind = existing?.kind ?? 'unicode';
	let image_url = existing?.image_url;
	if (!existing && value !== picked) {
		image_url = composerEmojiList().find((e) => e.shortcode === value)?.url;
		if (!image_url) throw new Error(`Emoji :${value}: is no longer available`);
		kind = 'custom_emoji';
	}
	await idpJson(path, {
		method: 'POST',
		body: JSON.stringify({ kind, value, image_url })
	});
	applyOwnReaction(channelId, messageId, { kind, value, image_url }, true);
}
