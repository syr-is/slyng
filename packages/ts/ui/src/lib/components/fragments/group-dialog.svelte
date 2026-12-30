<script lang="ts">
	import { goto } from '$app/navigation';
	import * as Avatar from '@slyng/ui/avatar';
	import { Button } from '@slyng/ui/button';
	import * as Dialog from '@slyng/ui/dialog';
	import * as Form from '@slyng/ui/form';
	import { Input } from '@slyng/ui/input';
	import { getAuth } from '@slyng/app-core/stores/auth.svelte';
	import {
		addToGroup,
		removeFromGroup,
		updateGroup
	} from '@slyng/app-core/stores/conversations.svelte';
	import type { DmChannelView } from '@slyng/app-core/stores/normalize';
	import { displayName, resolveProfile } from '@slyng/app-core/stores/profiles.svelte';
	import { proxied } from '@slyng/app-core/utils/proxy';
	import { UpdateGroupSchema } from '@slyng/types';
	import { toast } from 'svelte-sonner';
	import { defaults, superForm } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import FriendPicker from './friend-picker.svelte';
	import ImageField from './image-field.svelte';

	const { group, onClose }: { group: DmChannelView; onClose: () => void } = $props();

	const auth = getAuth();
	const myDid = $derived(auth.identity?.did);
	const iOwn = $derived(group.participants.some((p) => p.user_id === myDid && p.is_owner));
	let busy = $state(false);

	const NameSchema = UpdateGroupSchema.pick({ name: true });
	// svelte-ignore state_referenced_locally
	const form = superForm(defaults({ name: group.name ?? '' }, zod4(NameSchema)), {
		SPA: true,
		resetForm: false,
		validators: zod4Client(NameSchema),
		onUpdate: async ({ form: f }) => {
			if (f.valid) await run(() => updateGroup(group.id, f.data));
		}
	});
	const { form: data, enhance, submitting } = form;

	async function run(action: () => Promise<unknown>) {
		busy = true;
		try {
			await action();
		} catch (err) {
			toast.error(err instanceof Error ? err.message : 'Something went wrong');
		}
		busy = false;
	}

	const leave = () =>
		run(async () => {
			if (!myDid) return;
			await removeFromGroup(group.id, myDid);
			onClose();
			await goto('/channels/@me');
		});
</script>

<Dialog.Root open onOpenChange={(open) => !open && onClose()}>
	<Dialog.Content class="max-h-[90dvh] overflow-y-auto sm:max-w-md">
		<Dialog.Header>
			<Dialog.Title>Group</Dialog.Title>
			<Dialog.Description>
				Anyone here can add their friends and change the name or picture.
			</Dialog.Description>
		</Dialog.Header>

		<form method="POST" use:enhance>
			<Form.Field {form} name="name">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Name</Form.Label>
						<div class="flex gap-2">
							<Input {...props} bind:value={$data.name} autocomplete="off" />
							<Form.Button variant="outline" disabled={$submitting}>Save</Form.Button>
						</div>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
		</form>

		<ImageField
			label="Picture"
			value={group.icon_url}
			onChange={(icon_url) => void run(() => updateGroup(group.id, { icon_url }))}
		/>

		<section class="space-y-2">
			<h3 class="text-sm font-medium">People ({group.participants.length})</h3>
			<ul class="max-h-56 overflow-y-auto rounded-md border border-border">
				{#each group.participants as person (person.user_id)}
					{@const profile = resolveProfile(person.user_id, person.instance_url)}
					{@const name = displayName(profile, person.user_id)}
					<li class="flex items-center gap-3 px-3 py-2">
						<Avatar.Root class="h-8 w-8">
							{#if profile.avatar_url}
								<Avatar.Image src={proxied(profile.avatar_url)} alt="" />
							{/if}
							<Avatar.Fallback class="text-xs">{name.slice(0, 2).toUpperCase()}</Avatar.Fallback>
						</Avatar.Root>
						<span class="min-w-0 flex-1 truncate text-sm">
							{name}{person.user_id === myDid ? ' (you)' : ''}
						</span>
						{#if person.is_owner}
							<span class="text-xs text-muted-foreground">Owner</span>
						{:else if iOwn}
							<Button
								variant="ghost"
								size="sm"
								disabled={busy}
								aria-label="Remove {name}"
								onclick={() => run(() => removeFromGroup(group.id, person.user_id))}
							>
								Remove
							</Button>
						{/if}
					</li>
				{/each}
			</ul>
		</section>

		<section class="space-y-2">
			<h3 class="text-sm font-medium">Add friends</h3>
			<FriendPicker
				exclude={group.participants.map((p) => p.user_id)}
				empty="All your friends are already here."
			>
				{#snippet action(did, name)}
					<Button
						variant="outline"
						size="sm"
						disabled={busy}
						aria-label="Add {name}"
						onclick={() => run(() => addToGroup(group.id, did))}
					>
						Add
					</Button>
				{/snippet}
			</FriendPicker>
		</section>

		<Dialog.Footer>
			<Button variant="destructive" disabled={busy} onclick={leave}>Leave group</Button>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
