<script lang="ts">
	import * as Dialog from '@slyng/ui/dialog';
	import * as Form from '@slyng/ui/form';
	import { Button } from '@slyng/ui/button';
	import { Input } from '@slyng/ui/input';
	import { checkDeletion, deleteAccount } from '@slyng/app-core/account-security';
	import { SecondFactorCancelled } from '@slyng/app-core/second-factor';
	import { downloadExport } from '@slyng/app-core/upload/identity-migration';
	import {
		getTransferState,
		loadTransfers,
		startExport,
		watchTransfers
	} from '@slyng/app-core/stores/transfers.svelte';
	import { formatBytes } from '@slyng/app-core/utils/proxy';
	import TransferProgress from '@slyng/ui/fragments/transfer-progress.svelte';
	import { AccountDeletionSchema, type AccountDeletionCheck } from '@slyng/types';
	import { Download } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';
	import { defaults, superForm } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';

	let open = $state(false);
	let check = $state<AccountDeletionCheck | null>(null);
	let busy = $state(false);

	const transfers = getTransferState();
	const copy = $derived(transfers.overview?.export ?? null);
	const copying = $derived(copy?.status === 'queued' || copy?.status === 'working');

	$effect(() => {
		if (open) return watchTransfers();
	});

	async function start() {
		try {
			[check] = await Promise.all([checkDeletion(), loadTransfers()]);
			open = true;
		} catch (err) {
			toast.error(err instanceof Error ? err.message : 'Something went wrong');
		}
	}

	const form = superForm(defaults(zod4(AccountDeletionSchema)), {
		id: 'delete-account',
		SPA: true,
		validators: zod4Client(AccountDeletionSchema),
		onUpdate: async ({ form: f, cancel }) => {
			if (!f.valid) return;
			try {
				await deleteAccount(f.data);
				// The app may have been offline when the server said goodbye.
				window.location.href = `/login?error=${encodeURIComponent('Your account was deleted.')}`;
			} catch (err) {
				cancel();
				if (err instanceof SecondFactorCancelled) return;
				toast.error(err instanceof Error ? err.message : 'Failed to delete your account');
			}
		}
	});
	const { form: data, enhance, submitting, validateForm } = form;

	async function run(task: () => Promise<void>) {
		busy = true;
		try {
			await task();
		} catch (err) {
			if (!(err instanceof SecondFactorCancelled)) {
				toast.error(err instanceof Error ? err.message : 'Something went wrong');
			}
		}
		busy = false;
	}

	async function downloadCopy() {
		if (transfers.overview?.has_aegis && !(await validateForm({ update: true })).valid) return;
		await run(async () => {
			await downloadExport(transfers.overview?.has_aegis ? $data.password : undefined);
			toast.success('Your download has started');
		});
	}
</script>

<section class="mt-6 space-y-3 rounded-md border border-destructive/40 p-4">
	<h2 class="text-sm font-medium">Delete account</h2>
	<p class="text-sm text-muted-foreground">
		Removes your account, profile, posts, stories and files from this server for good.
	</p>
	<Button size="sm" variant="destructive" onclick={start}>Delete account…</Button>
</section>

<Dialog.Root bind:open>
	<Dialog.Content class="max-h-[90dvh] overflow-y-auto sm:max-w-md">
		<Dialog.Header>
			<Dialog.Title>Delete your account?</Dialog.Title>
			<Dialog.Description>
				{check?.owned_servers.length
					? 'You own servers here. Hand each one over or delete it first, in its settings.'
					: check?.owned_teams?.length
						? 'You are the only owner of a team for bots. Make somebody else an owner, or delete the team first.'
						: 'This happens right away and nobody can undo it.'}
			</Dialog.Description>
		</Dialog.Header>
		{#if check?.owned_servers.length}
			<ul class="divide-y divide-border rounded-md border border-border">
				{#each check.owned_servers as server (server.id)}
					<li class="flex items-center gap-3 px-3 py-2">
						<span class="min-w-0 flex-1 truncate text-sm">{server.name}</span>
						<Button
							size="sm"
							variant="outline"
							href="/channels/{encodeURIComponent(server.id)}/settings"
						>
							Open settings
						</Button>
					</li>
				{/each}
			</ul>
		{:else if check?.owned_teams?.length}
			<ul class="divide-y divide-border rounded-md border border-border">
				{#each check.owned_teams as team (team.id)}
					<li class="flex items-center gap-3 px-3 py-2">
						<span class="min-w-0 flex-1 truncate text-sm">{team.name}</span>
						<Button
							size="sm"
							variant="outline"
							href="/developers/teams/{encodeURIComponent(team.id)}"
						>
							Open team
						</Button>
					</li>
				{/each}
			</ul>
		{:else}
			<ul class="list-disc space-y-1.5 pl-5 text-sm text-muted-foreground">
				<li>You leave every server and lose your friends list here.</li>
				<li>Files you sent in channels and direct messages are deleted too.</li>
				<li>
					The text of your messages stays in those conversations under "Deleted account", unless you
					choose below to erase it.
				</li>
				<li>If you've moved this ID to another server, your account there isn't touched.</li>
				<li>
					Registries you announced this ID to aren't told. If you're not moving, remove them under
					Discovery first.
				</li>
			</ul>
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
				<div class="space-y-2 rounded-md border border-border p-3">
					<p class="text-sm">
						Without a copy you can't take this ID to another server, or get it back.
					</p>
					{#if copying}
						<TransferProgress
							transfer={copy}
							note="Deleting your account now would stop it. You can close this and come back when it's ready."
						/>
					{:else if copy?.status === 'ready'}
						<p class="text-sm text-muted-foreground">
							Your copy from {new Date(copy.created_at).toLocaleString()} is ready{copy.size
								? `: ${formatBytes(copy.size)}`
								: ''}. It goes away with your account, so wait until the download has finished
							before you delete.
						</p>
						<div class="flex flex-wrap gap-2">
							<Button type="button" size="sm" disabled={busy} onclick={downloadCopy}>
								<Download class="mr-1.5 h-4 w-4" />
								Download
							</Button>
							<Button
								type="button"
								size="sm"
								variant="outline"
								disabled={busy}
								onclick={() => run(startExport)}
							>
								Make a new copy
							</Button>
						</div>
					{:else}
						{#if copy?.status === 'failed'}
							<p role="alert" class="text-sm text-destructive">
								{copy.error ?? "The copy couldn't be made."} You can try again.
							</p>
						{/if}
						<Button
							type="button"
							size="sm"
							variant="outline"
							disabled={busy}
							onclick={() => run(startExport)}
						>
							Make a copy first
						</Button>
					{/if}
				</div>
				<label class="flex items-center gap-2 text-sm">
					<input
						type="checkbox"
						bind:checked={$data.delete_messages}
						class="h-4 w-4 accent-primary"
					/>
					Also erase all my messages
				</label>
				<Dialog.Footer>
					<Button type="button" variant="outline" onclick={() => (open = false)}>Cancel</Button>
					<Form.Button variant="destructive" disabled={$submitting}>
						{$submitting ? 'Deleting…' : 'Delete my account'}
					</Form.Button>
				</Dialog.Footer>
			</form>
		{/if}
	</Dialog.Content>
</Dialog.Root>
