<script lang="ts">
	import { endGrant } from '@slyng/app-core/stores/connections.svelte';
	import { endDevice } from '@slyng/app-core/signing/signatures.svelte';
	import { getAuth } from '@slyng/app-core/stores/auth.svelte';
	import { displayName, resolveProfile } from '@slyng/app-core/stores/profiles.svelte';
	import { onWsEvent } from '@slyng/app-core/stores/ws.svelte';
	import { originHost } from '@slyng/app-core/utils/proxy';
	import { WsOp, type SignatureInfo, type SignatureKey, type SignatureReply } from '@slyng/types';
	import { Button } from '@slyng/ui/button';
	import * as Dialog from '@slyng/ui/dialog';
	import { toast } from 'svelte-sonner';
	import ConfirmDialog from '../confirm-dialog.svelte';
	import { describeKey, describeState, NOT_SIGNED, summary } from './texts';

	const {
		person,
		load,
		onClose
	}: {
		/** The name of whoever this was done for. */
		person: string;
		load: () => Promise<SignatureReply>;
		onClose: () => void;
	} = $props();

	const auth = getAuth();
	let signature = $state<SignatureInfo | null>(null);
	let status = $state<'loading' | 'done' | 'failed'>('loading');
	let ending = $state<SignatureKey | null>(null);

	async function reload() {
		try {
			({ signature } = await load());
			status = 'done';
		} catch {
			status = 'failed';
		}
	}
	$effect(() => {
		void reload();
		// One of the keys may have been ended somewhere else.
		return onWsEvent(WsOp.CONNECTIONS_UPDATE, reload);
	});

	const names = $derived.by(() => {
		const { site = '', bot_did = null, did = '' } = signature ?? {};
		const bot = bot_did ? displayName(resolveProfile(bot_did, site), bot_did) : '';
		return { person, bot, site: originHost(site), mine: did === auth.identity?.did };
	});

	const at = (time: string) =>
		new Date(time).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' });

	async function copyProof(proof: object) {
		try {
			await navigator.clipboard.writeText(JSON.stringify(proof, null, 2));
			toast.success('Proof copied');
		} catch {
			toast.error("Couldn't copy it");
		}
	}

	async function end({ holder, grant_id }: SignatureKey) {
		if (!grant_id) return;
		await (holder === 'device' ? endDevice(grant_id) : endGrant(grant_id));
		await reload();
	}
</script>

<Dialog.Root open onOpenChange={(open) => !open && onClose()}>
	<Dialog.Content class="max-h-[90dvh] overflow-y-auto sm:max-w-xl" data-testid="signature">
		<Dialog.Header class="text-left">
			<Dialog.Title>Who signed this</Dialog.Title>
			<Dialog.Description>
				{#if status === 'loading'}Loading…
				{:else if status === 'failed'}Couldn't check this right now.
				{:else if signature}{summary(signature, names)}
				{:else}{NOT_SIGNED}{/if}
			</Dialog.Description>
		</Dialog.Header>

		{#if status === 'failed'}
			<Button variant="outline" class="justify-self-start" onclick={reload}>Try again</Button>
		{:else if signature}
			{@const info = signature}
			<table class="w-full text-left text-sm">
				<thead class="hidden text-xs text-muted-foreground sm:table-header-group">
					<tr>
						<th class="py-1 pr-3 font-medium">Key</th>
						<th class="py-1 pr-3 font-medium">Held by</th>
						<th class="py-1 pr-3 font-medium">Hosted at</th>
						<th class="py-1 font-medium">Status</th>
					</tr>
				</thead>
				<tbody>
					{#each info.keys as key (key.key)}
						{@const { title, holder } = describeKey(key, names)}
						<tr class="block border-t border-border py-2 sm:table-row sm:py-0">
							<td class="block break-words font-medium sm:table-cell sm:py-2 sm:pr-3">{title}</td>
							<td class="block break-words sm:table-cell sm:py-2 sm:pr-3">
								<span class="text-muted-foreground sm:hidden">Held by</span>
								{holder}
							</td>
							<td class="block break-all sm:table-cell sm:py-2 sm:pr-3">
								<span class="text-muted-foreground sm:hidden">Hosted at</span>
								{originHost(key.host)}
							</td>
							<td class="block sm:table-cell sm:py-2">
								<span class={key.state === 'invalid' || key.state === 'ended_before' ? 'text-destructive' : ''}>
									{describeState(key, info, names)}
								</span>
								{#if key.can_end}
									<Button
										variant="outline"
										size="sm"
										class="mt-1 block tap:h-11"
										onclick={() => (ending = key)}
									>
										{key.holder === 'device' ? 'Sign out' : 'End'}
									</Button>
								{/if}
							</td>
						</tr>
					{/each}
				</tbody>
			</table>

			<details class="text-sm">
				<summary class="cursor-pointer text-muted-foreground tap:py-2">Details</summary>
				<dl class="mt-2 space-y-2">
					{#each [['Signed', at(info.signed_at)], [`Arrived at ${names.site}`, at(info.received_at)], ['ID of the action', info.action_id]] as [name, value] (name)}
						<div>
							<dt class="text-xs text-muted-foreground">{name}</dt>
							<dd class="break-all">{value}</dd>
						</div>
					{/each}
					{#each info.keys as key (key.key)}
						<div>
							<dt class="text-xs text-muted-foreground">
								{describeKey(key, names).title}{#if key.created_at}, since {at(key.created_at)}{/if}
							</dt>
							<dd class="font-mono text-xs break-all">{key.key}</dd>
							{#if key.grant_id}
								<dd class="font-mono text-xs break-all text-muted-foreground">{key.grant_id}</dd>
							{/if}
						</div>
					{/each}
				</dl>
				{#if info.signed_by === 'site'}
					<p class="mt-2 text-muted-foreground">
						The site signs when a device has no key of its own. That proves less, because the site
						could do it alone.
					</p>
				{/if}
				{#if info.proof}
					{@const proof = info.proof}
					<Button variant="outline" size="sm" class="mt-3 tap:h-11" onclick={() => copyProof(proof)}>
						Copy proof
					</Button>
					<p class="mt-1 text-xs text-muted-foreground">
						Anyone can check it without Slyng. It doesn't contain the text.
					</p>
				{/if}
			</details>
		{/if}
	</Dialog.Content>
</Dialog.Root>

{#if ending}
	{@const key = ending}
	{@const { holder } = describeKey(key, names)}
	{#if key.holder === 'device'}
		<ConfirmDialog
			title="Sign out {holder}?"
			text="That ends its key, and it has to sign in again. What it signed before stays valid."
			action="Sign out"
			run={() => end(key)}
			onClose={() => (ending = null)}
		/>
	{:else}
		<ConfirmDialog
			title="End this permission of {names.bot}?"
			text="It can no longer do this for you. What it did before stays."
			action="End"
			run={() => end(key)}
			onClose={() => (ending = null)}
		/>
	{/if}
{/if}
