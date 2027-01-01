<script lang="ts">
	import { Button } from '@slyng/ui/button';
	import * as Form from '@slyng/ui/form';
	import { Input } from '@slyng/ui/input';
	import {
		mayWith,
		onIntegrationsChange,
		serverAddress
	} from '@slyng/app-core/stores/integrations.svelte';
	import {
		addWebsiteSecret,
		getWebsite,
		removeWebsite,
		removeWebsiteSecret,
		saveWebsite
	} from '@slyng/app-core/stores/sign-in';
	import { formatAgo } from '@slyng/app-core/utils/date';
	import {
		WEBSITE_ADDRESSES,
		WEBSITE_SECRETS,
		type BotView,
		type BotWebsiteView,
		type WebsiteSecretView
	} from '@slyng/types';
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { defaults, superForm } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import { z } from 'zod';
	import ConfirmDialog from '../confirm-dialog.svelte';
	import SecretDialog from '../secret-dialog.svelte';
	import CopyBlock from './copy-block.svelte';
	import MadeBy from './made-by.svelte';
	import { tellProblem } from './problem';
	import SwitchRow from './switch-row.svelte';

	const { bot }: { bot: BotView } = $props();

	const mayChange = $derived(mayWith(bot, 'secrets'));
	let view = $state<BotWebsiteView | null>(null);
	let failed = $state(false);
	let removing = $state(false);
	let ending = $state<WebsiteSecretView | null>(null);
	let secret = $state<string | null>(null);
	let making = $state(false);

	const lines = (text: string) =>
		text
			.split('\n')
			.map((line) => line.trim())
			.filter(Boolean);

	const FormSchema = z.object({
		addresses: z
			.string()
			.refine((text) => lines(text).length > 0, 'Enter at least one address')
			.refine(
				(text) => lines(text).length <= WEBSITE_ADDRESSES,
				`Up to ${WEBSITE_ADDRESSES} addresses`
			),
		has_server: z.boolean().default(true),
		logout: z.string().trim().max(500)
	});
	const form = superForm(defaults(zod4(FormSchema)), {
		SPA: true,
		resetForm: false,
		validators: zod4Client(FormSchema),
		onUpdate: async ({ form: f }) => {
			if (!f.valid) return;
			try {
				view = await saveWebsite(bot.did, {
					redirect_uris: lines(f.data.addresses),
					client_type: f.data.has_server ? 'confidential' : 'public',
					backchannel_logout_uri: f.data.logout || null
				});
				toast.success('Saved');
			} catch (err) {
				toast.error(err instanceof Error ? err.message : "Couldn't save the website");
			}
		}
	});
	const { form: data, enhance, submitting } = form;

	async function load() {
		try {
			const found = await getWebsite(bot.did);
			// What someone is typing stays, whatever else changes.
			if (!view && found.website) {
				$data = {
					addresses: found.website.redirect_uris.join('\n'),
					has_server: found.website.client_type === 'confidential',
					logout: found.website.backchannel_logout_uri ?? ''
				};
			}
			view = found;
			failed = false;
		} catch (err) {
			failed = !view;
			toast.error(err instanceof Error ? err.message : "Couldn't load the website");
		}
	}
	onMount(() => {
		void load();
		return onIntegrationsChange(load);
	});

	async function makeSecret() {
		making = true;
		try {
			secret = (await addWebsiteSecret(bot.did)).secret;
			await load();
		} catch (err) {
			tellProblem(err, "Couldn't make a secret");
		}
		making = false;
	}
</script>

<h1 class="mb-1 text-xl font-semibold">Sign in with Slyng</h1>
<p class="mb-4 text-sm text-muted-foreground">
	People can sign in to a website of yours with their account here. It learns only what they agree
	to. <a
		class="text-primary underline"
		href="https://docs.slyng.gg/bots/sign-in"
		target="_blank"
		rel="noopener noreferrer">How to add it</a
	>
</p>

{#if view}
	<form method="POST" use:enhance>
		<fieldset disabled={!mayWith(bot, 'write')} class="space-y-4">
			<Form.Field {form} name="addresses">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Where people come back to</Form.Label>
						<textarea
							{...props}
							bind:value={$data.addresses}
							rows="3"
							inputmode="url"
							autocomplete="off"
							autocapitalize="off"
							spellcheck="false"
							placeholder={bot.sandbox
								? 'http://localhost:3000/signed-in'
								: 'https://bot.example.com/signed-in'}
							class="w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-base shadow-xs md:text-sm"
						></textarea>
					{/snippet}
				</Form.Control>
				<Form.Description>
					Full addresses, one on each line. The website has to use exactly the same one.
				</Form.Description>
				<Form.FieldErrors />
			</Form.Field>
			<div class="rounded-lg border border-border bg-card px-3">
				<SwitchRow
					label="It has a server that keeps a secret"
					hint="Turn this off for a website or app that runs only on people's own devices."
					checked={$data.has_server}
					onChange={(on) => ($data.has_server = on)}
				/>
			</div>
			<Form.Field {form} name="logout">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>
							Where to tell it that someone removed it
							<span class="font-normal text-muted-foreground">(optional)</span>
						</Form.Label>
						<Input
							{...props}
							bind:value={$data.logout}
							inputmode="url"
							autocomplete="off"
							placeholder="https://bot.example.com/signed-out"
						/>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
			<div class="flex flex-wrap gap-2">
				<Form.Button disabled={$submitting}>Save</Form.Button>
				{#if view.website}
					<Button type="button" variant="outline" onclick={() => (removing = true)}>
						Remove website
					</Button>
				{/if}
			</div>
		</fieldset>
	</form>

	{#if view.website}
		<section class="mt-8 space-y-2">
			<h2 class="text-sm font-medium">What the website needs</h2>
			<p class="text-sm text-muted-foreground">The site</p>
			<CopyBlock text={serverAddress()} label="the address of the site" />
			<p class="text-sm text-muted-foreground">Client ID</p>
			<CopyBlock text={bot.did} label="the client ID" />
		</section>
	{/if}

	{#if view.website?.client_type === 'confidential'}
		<section class="mt-6 space-y-3">
			<h2 class="text-sm font-medium">Secrets</h2>
			<p class="text-sm text-muted-foreground">
				The website's server proves with one that it is yours. You can have {WEBSITE_SECRETS}, to
				replace one while the other still works.
			</p>
			{#if view.secrets.length}
				<ul class="divide-y divide-border rounded-lg border border-border bg-card">
					{#each view.secrets as one, i (one.id)}
						<li class="flex items-center gap-3 p-3">
							<div class="min-w-0 flex-1">
								<p class="truncate text-sm">
									Secret {i + 1}
									<span class="text-muted-foreground">· made {formatAgo(one.created_at)}</span>
								</p>
								<MadeBy {bot} of={one} />
							</div>
							{#if mayChange}
								<Button
									variant="destructive"
									class="h-9"
									aria-label="Delete secret {i + 1}"
									onclick={() => (ending = one)}
								>
									Delete
								</Button>
							{/if}
						</li>
					{/each}
				</ul>
			{/if}
			{#if mayChange && view.secrets.length < WEBSITE_SECRETS}
				<Button variant="outline" disabled={making} onclick={makeSecret}>Make a secret</Button>
			{/if}
		</section>
	{/if}
{:else}
	<p class="text-sm text-muted-foreground">
		{failed ? "Couldn't load it. Try again later." : 'Loading…'}
	</p>
{/if}

{#if removing}
	<ConfirmDialog
		title="Remove the website?"
		text="Nobody can sign in to it with Slyng anymore, and its secrets stop working."
		action="Remove"
		run={async () => {
			view = await removeWebsite(bot.did);
			form.reset();
		}}
		onClose={() => (removing = false)}
	/>
{/if}

{#if ending}
	{@const { id } = ending}
	<ConfirmDialog
		title="Delete this secret?"
		text="A website that still uses it can't sign anyone in."
		action="Delete"
		run={async () => {
			view = await removeWebsiteSecret(bot.did, id);
		}}
		onClose={() => (ending = null)}
	/>
{/if}

{#if secret}
	<SecretDialog
		title="Website secret"
		{secret}
		filename="slyng-website-secret.txt"
		hint="Keep it on your server, and never in a page."
		onClose={() => (secret = null)}
	/>
{/if}
