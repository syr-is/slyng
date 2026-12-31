<script lang="ts">
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { Button } from '@slyng/ui/button';
	import ExportDownloadDialog from '@slyng/ui/fragments/export-download-dialog.svelte';
	import NewIdDialog from '@slyng/ui/fragments/new-id-dialog.svelte';
	import TransferProgress from '@slyng/ui/fragments/transfer-progress.svelte';
	import { newIdOffered } from '@slyng/app-core/account-security';
	import { downloadExport } from '@slyng/app-core/upload/identity-migration';
	import {
		cancelUpload,
		getTransferState,
		importFile,
		loadTransfers,
		removeTransfer,
		startExport,
		watchTransfers
	} from '@slyng/app-core/stores/transfers.svelte';
	import { formatBytes } from '@slyng/app-core/utils/proxy';
	import type { IdentityImportVerification, Transfer } from '@slyng/types';
	import { Download, Loader2, Upload } from '@lucide/svelte';

	const USUAL_LIMIT = 2 * 1024 ** 3;
	const KEEP_GOING = "You can close this page, we'll keep going.";

	const CHECKED: Record<IdentityImportVerification, string> = {
		signed: 'The file is signed with your key, so nobody changed it.',
		unsigned:
			"The file isn't signed, because your key is on your own device. Everything in it arrived undamaged.",
		'legacy-unverified':
			"This is an older kind of export without a signature, so we can't tell whether somebody changed it. Export again from an up-to-date server to get a signed one."
	};

	const transfers = getTransferState();
	const overview = $derived(transfers.overview);
	const exported = $derived(overview?.export ?? null);
	const imported = $derived(overview?.import ?? null);
	const isRunning = (t: Transfer | null) => t?.status === 'queued' || t?.status === 'working';

	let problem = $state<string | null>(null);
	let busy = $state(false);
	let askPassword = $state(false);
	let fileInput: HTMLInputElement | undefined = $state();

	onMount(watchTransfers);
	onMount(() => void load());

	let newId = $state<'none' | 'offered' | 'open'>('none');
	onMount(async () => {
		if (await newIdOffered().catch(() => false)) newId = 'offered';
	});

	async function load() {
		problem = null;
		try {
			await loadTransfers();
		} catch (err) {
			problem = err instanceof Error ? err.message : 'Something went wrong';
		}
	}

	async function run(task: () => Promise<void>) {
		if (busy) return;
		busy = true;
		try {
			await task();
		} catch (err) {
			toast.error(err instanceof Error ? err.message : 'Something went wrong');
		}
		busy = false;
	}

	const cancel = (transfer: Transfer) =>
		run(async () => {
			await removeTransfer(transfer);
			toast.success(
				transfer.kind === 'export'
					? 'Export cancelled'
					: 'Import cancelled. What was already added stays.'
			);
		});

	function download() {
		if (overview?.has_aegis) {
			askPassword = true;
			return;
		}
		void run(async () => {
			await downloadExport();
			toast.success('Your download has started');
		});
	}

	async function pickFile(e: Event & { currentTarget: HTMLInputElement }) {
		const input = e.currentTarget;
		const file = input.files?.[0];
		input.value = '';
		if (!file || !overview) return;
		if (file.size > overview.max_bytes) {
			toast.error(
				`This file is ${formatBytes(file.size)}. This server takes files up to ${formatBytes(overview.max_bytes)}.`
			);
			return;
		}
		try {
			await importFile(file);
		} catch (err) {
			toast.error(err instanceof Error ? err.message : 'Import failed');
		}
	}

	const when = (iso: string) =>
		new Date(iso).toLocaleString(undefined, {
			weekday: 'long',
			hour: 'numeric',
			minute: '2-digit'
		});
</script>

<div class="space-y-6">
	<div>
		<h1 class="text-xl font-semibold">Export and import</h1>
		<p class="mt-1 text-sm text-muted-foreground">
			Take your profile, posts, stories, emoji, GIFs and files with you in one file, as a backup or
			to move to another server. Messages stay on the server they were sent on.
		</p>
	</div>

	{#if newId !== 'none'}
		<section
			class="flex flex-col items-start gap-3 rounded-md border border-border p-4 sm:flex-row sm:justify-between"
		>
			<div>
				<h2 class="text-sm font-medium">A safer ID</h2>
				<p class="mt-1 text-sm text-muted-foreground">
					Your account can get a new ID with a second key, which also holds up against quantum
					computers.
				</p>
			</div>
			<Button size="sm" onclick={() => (newId = 'open')}>See what changes</Button>
		</section>
	{/if}

	{#if !overview && problem}
		<div class="flex items-center justify-between gap-3 rounded-md border border-border p-4">
			<p role="alert" class="text-sm text-destructive">{problem}</p>
			<Button size="sm" variant="outline" onclick={load}>Try again</Button>
		</div>
	{:else if !overview}
		<Loader2 class="size-5 animate-spin text-muted-foreground" aria-label="Loading" />
	{:else}
		<section class="space-y-4 rounded-md border border-border p-4">
			<div class="flex flex-col items-start gap-3 sm:flex-row sm:justify-between">
				<div>
					<h2 class="text-sm font-medium">Export</h2>
					<p class="mt-1 text-sm text-muted-foreground">
						{#if overview.has_aegis}
							Get everything as a signed <code class="text-xs">.zip</code> file. To move, choose "Import
							it" when you make an account on the new server, and use the same password. The file holds
							your key, locked with that password, so keep it private.
						{:else}
							Get everything as a <code class="text-xs">.zip</code> file. Your key is on your own device,
							so the file isn't signed. On another server, sign in with your key first, then import the
							file here in Settings.
						{/if}
					</p>
				</div>
				{#if !isRunning(exported) && exported?.status !== 'ready'}
					<Button size="sm" disabled={busy} onclick={() => run(startExport)}>
						<Download class="mr-1.5 size-4" />
						Export
					</Button>
				{/if}
			</div>

			{#if exported && isRunning(exported)}
				<TransferProgress transfer={exported} note={KEEP_GOING} />
				<Button size="sm" variant="outline" disabled={busy} onclick={() => cancel(exported)}>
					Cancel
				</Button>
			{:else if exported?.status === 'ready'}
				<div class="space-y-3">
					<p class="text-sm">
						Your export is ready{exported.size ? `: ${formatBytes(exported.size)}` : ''}.
						{#if exported.expires_at}
							<span class="text-muted-foreground">
								You can download it until {when(exported.expires_at)}.
							</span>
						{/if}
					</p>
					{#if (exported.size ?? 0) > USUAL_LIMIT}
						<p class="text-sm text-muted-foreground">
							Most servers only import files up to {formatBytes(USUAL_LIMIT)}. If you're moving, ask
							whoever runs the new server to allow more first.
						</p>
					{/if}
					<div class="flex flex-wrap gap-2">
						<Button size="sm" disabled={busy} onclick={download}>
							<Download class="mr-1.5 size-4" />
							Download
						</Button>
						<Button
							size="sm"
							variant="outline"
							disabled={busy}
							onclick={() => run(() => removeTransfer(exported))}
						>
							Delete this export
						</Button>
					</div>
				</div>
			{:else if exported?.status === 'failed'}
				<p role="alert" class="text-sm text-destructive">
					{exported.error ?? "The export didn't work."} You can try again.
				</p>
			{/if}
		</section>

		<section class="space-y-4 rounded-md border border-border p-4">
			<div class="flex flex-col items-start gap-3 sm:flex-row sm:justify-between">
				<div>
					<h2 class="text-sm font-medium">Import</h2>
					<p class="mt-1 text-sm text-muted-foreground">
						Bring back a file you exported from this same account, up to {formatBytes(
							overview.max_bytes
						)}. It is added to what's here, and anything that's in both is updated.
					</p>
				</div>
				{#if transfers.uploaded === null && !isRunning(imported)}
					<Button size="sm" variant="outline" onclick={() => fileInput?.click()}>
						<Upload class="mr-1.5 size-4" />
						Import
					</Button>
				{/if}
			</div>

			{#if transfers.uploaded !== null}
				<TransferProgress
					transfer={imported}
					uploaded={transfers.uploaded}
					note="Keep Slyng open until it's uploaded."
				/>
				<Button size="sm" variant="outline" onclick={cancelUpload}>Cancel</Button>
			{:else if imported && isRunning(imported)}
				<TransferProgress transfer={imported} note={KEEP_GOING} />
				<Button size="sm" variant="outline" disabled={busy} onclick={() => cancel(imported)}>
					Cancel
				</Button>
			{:else if imported?.status === 'uploading'}
				<p class="text-sm text-muted-foreground">
					The last upload didn't finish. Choose the file again to start over.
				</p>
			{:else if imported?.status === 'failed'}
				<p role="alert" class="text-sm text-destructive">
					{imported.error ?? "The import didn't work."}
				</p>
			{:else if imported?.status === 'done' && imported.result}
				{@const c = imported.result.imported}
				<div class="space-y-1 text-sm">
					<p>
						Import finished: {c.posts} posts, {c.stories} stories, {c.emojis} emoji, {c.gifs} GIFs and
						{c.uploads} files.
					</p>
					<p class="text-muted-foreground">{CHECKED[imported.result.verification]}</p>
				</div>
			{/if}
		</section>
	{/if}

	<input
		type="file"
		accept=".zip,application/zip"
		class="hidden"
		aria-label="File to import"
		bind:this={fileInput}
		onchange={pickFile}
	/>
</div>

<ExportDownloadDialog bind:open={askPassword} />
{#if newId === 'open'}
	<NewIdDialog onClose={(done) => (newId = done ? 'none' : 'offered')} />
{/if}
