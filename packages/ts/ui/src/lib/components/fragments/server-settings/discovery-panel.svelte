<script lang="ts">
	import * as Form from '@slyng/ui/form';
	import { Button } from '@slyng/ui/button';
	import { Input } from '@slyng/ui/input';
	import { getPerms } from '@slyng/app-core/stores/perms.svelte';
	import {
		getServerListing,
		saveServerListing
	} from '@slyng/app-core/stores/public-servers.svelte';
	import { getServerState } from '@slyng/app-core/stores/servers.svelte';
	import { onWsEvent } from '@slyng/app-core/stores/ws.svelte';
	import {
		MAX_APPLICATION_QUESTIONS,
		MAX_SERVER_TAGS,
		ServerListingSchema,
		WsOp,
		type ServerListing,
		type ServerListingView
	} from '@slyng/types';
	import { Loader2, Plus, X } from '@lucide/svelte';
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { defaults, superForm } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import { z } from 'zod';
	import SwitchRow from '../developers/switch-row.svelte';

	const { serverId, onApplications }: { serverId: string; onApplications: () => void } = $props();

	const perms = getPerms();
	const server = $derived(getServerState().activeServer);
	let listing = $state<ServerListingView | null>(null);
	let failed = $state(false);

	async function load() {
		try {
			listing = await getServerListing(serverId);
			failed = false;
		} catch {
			failed = true;
		}
	}
	onMount(() => {
		void load();
		return onWsEvent(WsOp.SERVER_UPDATE, (data) => {
			if (String((data as { id?: unknown }).id) === serverId) void load();
		});
	});

	async function save(changes: ServerListing): Promise<boolean> {
		try {
			listing = await saveServerListing(serverId, changes);
			return true;
		} catch (err) {
			toast.error(err instanceof Error ? err.message : "Couldn't save that");
			return false;
		}
	}

	const tagsOf = (text: string) => text.split(/[\s,]+/).filter(Boolean);
	const shape = ServerListingSchema.shape;
	const Schema = z.object({
		tags: z.string().superRefine((text, ctx) => {
			const result = shape.tags.safeParse(tagsOf(text));
			if (result.success) return;
			const message =
				tagsOf(text).length > MAX_SERVER_TAGS
					? `Use up to ${MAX_SERVER_TAGS} tags`
					: 'Tags can only have letters, numbers and _';
			ctx.addIssue({ code: 'custom', message });
		}),
		questions: z
			.array(z.string().trim().min(1, 'Write a question').max(200, 'Use up to 200 characters'))
			.max(MAX_APPLICATION_QUESTIONS)
	});
	const form = superForm(defaults({ tags: '', questions: [] as string[] }, zod4(Schema)), {
		SPA: true,
		dataType: 'json',
		resetForm: false,
		validators: zod4Client(Schema),
		onUpdate: async ({ form: f }) => {
			if (!f.valid) return;
			if (await save({ tags: tagsOf(f.data.tags), questions: f.data.questions })) {
				toast.success('Saved');
			}
		}
	});
	const { form: data, errors, enhance, submitting } = form;

	/** Compared as text, so that other changes leave what is being typed alone. */
	const saved = $derived(listing && JSON.stringify([listing.tags.join(', '), listing.questions]));
	$effect(() => {
		if (!saved) return;
		const [tags, questions] = JSON.parse(saved) as [string, string[]];
		data.set({ tags, questions });
	});

	const described = $derived(!!server?.description?.trim());
	const listHint = $derived.by(() => {
		if (listing?.list_blocked) return 'An admin of this site took it off the list.';
		if (server?.sandbox_did) return 'Test servers of bots stay private.';
		if (!described && !listing?.listed) return 'Write a description under Profile first.';
		return 'Everyone on this site can find it, with its name, pictures, description and number of members.';
	});
</script>

{#if listing}
	<div class="space-y-6">
		<div class="divide-y divide-border rounded-xl border border-border bg-card px-4 py-1">
			<SwitchRow
				label="Show in the public list"
				hint={listHint}
				checked={listing.listed}
				disabled={!listing.listed && (listing.list_blocked || !!server?.sandbox_did || !described)}
				onChange={(listed) => void save({ listed })}
			/>
			<SwitchRow
				label="People have to apply"
				hint="Nobody gets in until someone accepts them, also with an invite. Bots are added as before."
				checked={listing.applications}
				onChange={(applications) => void save({ applications })}
			/>
		</div>

		<form method="POST" use:enhance class="space-y-5 rounded-xl border border-border bg-card p-4">
			<Form.Field {form} name="tags">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Tags</Form.Label>
						<Input {...props} bind:value={$data.tags} placeholder="tea, baking, cosy" />
					{/snippet}
				</Form.Control>
				<Form.Description>
					Up to {MAX_SERVER_TAGS}, with commas in between. They help people find your server.
				</Form.Description>
				<Form.FieldErrors />
			</Form.Field>

			<fieldset class="space-y-2">
				<legend class="text-sm font-medium">Questions for people who apply</legend>
				<p class="text-xs text-muted-foreground">
					Up to {MAX_APPLICATION_QUESTIONS}. Without any, they only send that they want to join.
				</p>
				{#each $data.questions as _, i (i)}
					<div class="flex items-center gap-2">
						<Input
							bind:value={$data.questions[i]}
							aria-label="Question {i + 1}"
							aria-invalid={$errors.questions?.[i] ? 'true' : undefined}
							placeholder="Why would you like to join?"
							maxlength={200}
						/>
						<Button
							type="button"
							variant="ghost"
							size="icon"
							class="tap:h-11 tap:w-11"
							aria-label="Remove question {i + 1}"
							onclick={() => ($data.questions = $data.questions.filter((_, n) => n !== i))}
						>
							<X class="h-4 w-4" />
						</Button>
					</div>
					{#if $errors.questions?.[i]}
						<p class="text-sm text-destructive">{$errors.questions[i]}</p>
					{/if}
				{/each}
				{#if $data.questions.length < MAX_APPLICATION_QUESTIONS}
					<Button
						type="button"
						variant="outline"
						class="h-9 tap:h-11"
						onclick={() => ($data.questions = [...$data.questions, ''])}
					>
						<Plus class="h-4 w-4" /> Add question
					</Button>
				{/if}
			</fieldset>

			<Form.Button class="tap:h-11" disabled={$submitting}>Save changes</Form.Button>
		</form>

		{#if listing.applications && perms.canReviewApplications}
			<Button variant="outline" class="tap:h-11" onclick={onApplications}>See applications</Button>
		{/if}
	</div>
{:else if failed}
	<p class="text-sm text-muted-foreground">That didn't load.</p>
	<Button variant="outline" class="mt-3 tap:h-11" onclick={load}>Try again</Button>
{:else}
	<Loader2 class="h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading" />
{/if}
