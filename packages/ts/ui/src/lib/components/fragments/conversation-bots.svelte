<script lang="ts">
	import { Bot } from '@lucide/svelte';
	import { WsOp, type ConversationBot } from '@slyng/types';
	import { getAuth } from '@slyng/app-core/stores/auth.svelte';
	import { botName, listConversationBots } from '@slyng/app-core/stores/integrations.svelte';
	import { displayName, resolveProfile } from '@slyng/app-core/stores/profiles.svelte';
	import { onWsEvent } from '@slyng/app-core/stores/ws.svelte';

	/** Says which bots read along because somebody here let them, before anyone writes. */
	const { channelId }: { channelId: string } = $props();
	const auth = getAuth();
	let bots = $state<ConversationBot[]>([]);
	let failed = $state(false);

	const nameOf = (did: string) => displayName(resolveProfile(did, undefined), did);
	const who = (did: string) => (did === auth.identity?.did ? 'You let' : `${nameOf(did)} lets`);

	$effect(() => {
		const id = channelId;
		let left = false;
		let wait = 5000;
		let retry: ReturnType<typeof setTimeout> | undefined;
		bots = [];
		failed = false;
		const load = async () => {
			clearTimeout(retry);
			try {
				const now = await listConversationBots(id);
				if (left) return;
				bots = now;
				failed = false;
				wait = 5000;
			} catch {
				if (left) return;
				failed = true;
				retry = setTimeout(load, wait);
				wait = Math.min(wait * 2, 60_000);
			}
		};
		void load();
		const stops = [
			onWsEvent(WsOp.CONVERSATION_BOTS, (data) => {
				if ((data as { channel_id: string }).channel_id === id) void load();
			}),
			// Something may have changed while there was no connection.
			onWsEvent(WsOp.READY, load)
		];
		return () => {
			left = true;
			clearTimeout(retry);
			for (const stop of stops) stop();
		};
	});
</script>

{#if bots.length || failed}
	<div
		class="flex gap-2 border-t border-border bg-muted/40 px-4 py-2 text-xs text-muted-foreground"
		role="status"
		data-testid="conversation-bots"
	>
		<Bot class="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
		<div class="min-w-0 space-y-0.5 break-words">
			{#each bots as { did, bot_did } (did + bot_did)}
				<p>{who(did)} {botName(bot_did)} read what is written here.</p>
			{/each}
			{#if failed}<p>Couldn't check whether a bot reads along here.</p>{/if}
		</div>
	</div>
{/if}
