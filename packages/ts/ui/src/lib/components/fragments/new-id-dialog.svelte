<script lang="ts">
	import * as Dialog from '@slyng/ui/dialog';
	import * as Form from '@slyng/ui/form';
	import { Button } from '@slyng/ui/button';
	import { Input } from '@slyng/ui/input';
	import { getNewId } from '@slyng/app-core/account-security';
	import { SecondFactorCancelled } from '@slyng/app-core/second-factor';
	import { PasswordConfirmSchema } from '@slyng/types';
	import { toast } from 'svelte-sonner';
	import { defaults, superForm } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';

	const { onClose }: { onClose: (done: boolean) => void } = $props();

	const STAYS = [
		'Your username, password, recovery code and second step',
		'Your servers, roles, friends, messages and files',
		'Links to your profile, and mentions of you'
	];
	const CHANGES = [
		'Your ID, everywhere on this server',
		'Other sites you signed in to with this account are disconnected. They will see a new person if you sign in there again',
		'Your other devices may have to be approved again to read encrypted messages'
	];

	const form = superForm(defaults(zod4(PasswordConfirmSchema)), {
		id: 'new-id',
		SPA: true,
		validators: zod4Client(PasswordConfirmSchema),
		onUpdate: async ({ form: f, cancel }) => {
			if (!f.valid) return;
			try {
				await getNewId(f.data.password);
				toast.success('Your account has its new ID');
				onClose(true);
			} catch (err) {
				cancel();
				if (err instanceof SecondFactorCancelled) return;
				toast.error(err instanceof Error ? err.message : "That didn't work");
			}
		}
	});
	const { form: data, enhance, submitting } = form;
</script>

{#snippet list(title: string, items: string[])}
	<div>
		<h3 class="font-medium">{title}</h3>
		<ul class="mt-1 list-disc space-y-1 pl-5 text-muted-foreground">
			{#each items as item (item)}<li>{item}</li>{/each}
		</ul>
	</div>
{/snippet}

<Dialog.Root open onOpenChange={(open) => !open && onClose(false)}>
	<Dialog.Content class="max-h-[90dvh] overflow-y-auto sm:max-w-md">
		<Dialog.Header>
			<Dialog.Title>Get a safer ID for your account</Dialog.Title>
			<Dialog.Description>
				The new ID comes with a second key that also holds up against quantum computers. You
				can't go back to the older one.
			</Dialog.Description>
		</Dialog.Header>
		<div class="space-y-3 text-sm">
			{@render list('What stays', STAYS)}
			{@render list('What changes', CHANGES)}
		</div>
		<form method="POST" use:enhance class="space-y-4">
			<Form.Field {form} name="password">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Password</Form.Label>
						<Input
							{...props}
							type="password"
							autocomplete="current-password"
							bind:value={$data.password}
						/>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
			<Dialog.Footer>
				<Button type="button" variant="outline" onclick={() => onClose(false)}>Not now</Button>
				<Form.Button disabled={$submitting}>
					{$submitting ? 'Moving your account…' : 'Get the new ID'}
				</Form.Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
