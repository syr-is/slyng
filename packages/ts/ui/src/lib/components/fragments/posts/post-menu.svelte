<script lang="ts">
	import { Button } from '@slyng/ui/button';
	import * as DropdownMenu from '@slyng/ui/dropdown-menu';
	import { getAuth } from '@slyng/app-core/stores/auth.svelte';
	import { setPostHidden } from '@slyng/app-core/stores/feed.svelte';
	import { getInstance } from '@slyng/app-core/stores/instance.svelte';
	import { getHost } from '@slyng/app-core/host';
	import { deletePost } from '@slyng/app-core/upload/idp-post';
	import { isLocalIdentity } from '@slyng/app-core/upload/idp-upload';
	import { Ellipsis, EyeOff, Flag, Link, Pencil, Trash2 } from '@lucide/svelte';
	import { goto } from '$app/navigation';
	import { toast } from 'svelte-sonner';
	import ConfirmDialog from '../confirm-dialog.svelte';
	import SiteReportDialog from '../site-report-dialog.svelte';

	const {
		did,
		localId,
		instanceUrl,
		href,
		hidden = false,
		onRemoved
	}: {
		did: string;
		localId: string;
		instanceUrl?: string;
		/** Its page in the app. */
		href: string;
		hidden?: boolean;
		/** After it was deleted or hidden. */
		onRemoved?: () => void;
	} = $props();

	const auth = getAuth();
	const instance = getInstance();
	const mine = $derived(did === auth.identity?.did);
	// Only what is on this site is for its admins.
	let local = $state(false);
	$effect(() => {
		void isLocalIdentity(instanceUrl).then((yes) => (local = yes));
	});
	let asking = $state<'report' | 'delete' | 'hide' | null>(null);
	const path = $derived(`/posts/${encodeURIComponent(did)}/${encodeURIComponent(localId)}/edit`);

	async function copy() {
		try {
			await navigator.clipboard.writeText(`${getHost() || window.location.origin}${href}`);
			toast.success('Link copied');
		} catch {
			toast.error("Couldn't copy the link");
		}
	}
</script>

<DropdownMenu.Root>
	<DropdownMenu.Trigger>
		{#snippet child({ props })}
			<Button
				{...props}
				variant="ghost"
				size="icon"
				class="size-8 shrink-0 rounded-full text-muted-foreground tap:size-11"
				aria-label="More about this post"
			>
				<Ellipsis />
			</Button>
		{/snippet}
	</DropdownMenu.Trigger>
	<DropdownMenu.Content align="end">
		<DropdownMenu.Item onSelect={copy}><Link /> Copy link</DropdownMenu.Item>
		{#if mine && local}
			<DropdownMenu.Item onSelect={() => goto(path)}><Pencil /> Edit</DropdownMenu.Item>
			<DropdownMenu.Item variant="destructive" onSelect={() => (asking = 'delete')}>
				<Trash2 /> Delete
			</DropdownMenu.Item>
		{:else if auth.identity && local && !hidden}
			<DropdownMenu.Item onSelect={() => (asking = 'report')}><Flag /> Report</DropdownMenu.Item>
			{#if instance.isAdmin}
				<DropdownMenu.Item variant="destructive" onSelect={() => (asking = 'hide')}>
					<EyeOff /> Hide from everyone
				</DropdownMenu.Item>
			{/if}
		{/if}
	</DropdownMenu.Content>
</DropdownMenu.Root>

{#if asking === 'report'}
	<SiteReportDialog
		kind="post"
		{did}
		id={localId}
		title="Report this post"
		onClose={() => (asking = null)}
	/>
{:else if asking === 'delete'}
	<ConfirmDialog
		title="Delete this post?"
		text="It is gone for everyone, and can't be brought back."
		action="Delete"
		run={() => deletePost(did, localId).then(onRemoved)}
		onClose={() => (asking = null)}
	/>
{:else if asking === 'hide'}
	<ConfirmDialog
		title="Hide this post?"
		text="Only its author will still see it. You can show it again in the settings, if it was reported."
		action="Hide"
		run={() => setPostHidden(did, localId, true).then(onRemoved)}
		onClose={() => (asking = null)}
	/>
{/if}
