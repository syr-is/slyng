<script lang="ts">
	// Public read view for a single post: `/p/[did]/[id]`. Resolves the post's
	// host instance (query `?instance=`, else the relations map, else — for your
	// own did — your session instance), fetches the public post through the
	// federated proxy, and renders it like the lists do.
	// Logged-out accessible (mirrors /u/[param]).
	import { page } from '$app/state';
	import { getAuth } from '@slyng/app-core/stores/auth.svelte';
	import { getRelations } from '@slyng/app-core/stores/relations.svelte';
	import { resolveManifest } from '@slyng/app-core/stores/profiles.svelte';
	import { resolveProfile, displayName } from '@slyng/app-core/stores/profiles.svelte';
	import { proxied } from '@slyng/app-core/utils/proxy';
	// Aliased: svelte-package names this component `PublicPost` from the
	// filename, and an identically-named type import collides in the generated
	// .d.ts, breaking the default export under verbatimModuleSyntax.
	import type { PublicPost as PublicPostData } from '@slyng/types';
	import { getOwnPost } from '@slyng/app-core/upload/idp-post';
	import { LoaderCircle } from '@lucide/svelte';
	import { goto } from '$app/navigation';
	import PostMedia from '../fragments/posts/post-media.svelte';
	import PostMenu from '../fragments/posts/post-menu.svelte';
	import { gistOf } from '../fragments/posts/post-html';
	import PostText from '../fragments/posts/post-text.svelte';
	import CommentThread from '../fragments/comment-thread.svelte';

	const auth = getAuth();
	const relations = getRelations();

	const did = $derived(page.params.did ? decodeURIComponent(page.params.did) : '');
	const localId = $derived(page.params.id ? decodeURIComponent(page.params.id) : '');
	const instanceUrl = $derived(
		page.url.searchParams.get('instance') ??
			relations.instanceFor?.(did) ??
			(did === auth.identity?.did ? auth.identity?.syr_instance_url : undefined) ??
			undefined
	);

	let loading = $state(true);
	let error = $state<string | null>(null);
	let post = $state<PublicPostData | null>(null);

	const profile = $derived(did && instanceUrl ? resolveProfile(did, instanceUrl) : null);
	const authorName = $derived(profile ? displayName(profile, did) : did.slice(0, 12));
	const author = $derived({
		name: authorName,
		avatar: profile?.avatar_url,
		time: post?.created_at
	});

	const format = $derived(post?.content_type === 'html' ? 'html' : 'markdown');
	const media = $derived(post?.type === 'media' && !!post.media_urls?.length);
	const gist = $derived(post?.type === 'blog' ? gistOf(post.content ?? '', format) : null);
	const large = $derived(!!gist?.brief && !post?.title && !post?.description);

	const href = $derived(
		`/p/${encodeURIComponent(did)}/${encodeURIComponent(localId)}` +
			(instanceUrl ? `?instance=${encodeURIComponent(instanceUrl)}` : '')
	);

	async function load(): Promise<void> {
		loading = true;
		error = null;
		post = null;
		if (!did || !localId) {
			error = 'Missing post reference.';
			loading = false;
			return;
		}
		if (!instanceUrl) {
			error = "Couldn't determine which instance hosts this post.";
			loading = false;
			return;
		}
		try {
			const manifest = await resolveManifest(did, instanceUrl);
			const base = manifest.endpoints.posts; // .../api/public/posts/<did>
			const url = `${base}/${encodeURIComponent(localId)}`;
			const res = await fetch(proxied(url), { headers: { Accept: 'application/json' } });
			// An admin may have hidden it, or it isn't public: its author still sees it.
			if (res.status === 404 && did === auth.identity?.did) {
				post = await getOwnPost(did, localId).catch(() => null);
				if (post) {
					loading = false;
					return;
				}
			}
			if (!res.ok) throw new Error(res.status === 404 ? 'Post not found.' : 'Failed to load post.');
			const body = (await res.json()) as { data: PublicPostData };
			post = body.data;
		} catch (e) {
			error = e instanceof Error ? e.message : 'Failed to load post.';
		}
		loading = false;
	}

	// Re-fetch whenever the route target changes.
	$effect(() => {
		void did;
		void localId;
		void instanceUrl;
		void load();
	});

	/** The link to the comments comes before the post has loaded. */
	function arrive(el: HTMLElement) {
		if (page.url.hash === '#comments') el.scrollIntoView();
	}

	function formatDate(iso: string): string {
		try {
			return new Date(iso).toLocaleDateString(undefined, {
				year: 'numeric',
				month: 'long',
				day: 'numeric'
			});
		} catch {
			return '';
		}
	}
</script>

{#snippet words(post: PublicPostData)}
	{#if post.title}
		<h1 class="text-2xl font-bold tracking-tight [overflow-wrap:anywhere]">{post.title}</h1>
	{/if}
	{#if post.description}
		<PostText text={post.description} type="plain" class="mt-1 text-muted-foreground" />
	{/if}
{/snippet}

<article class="mx-auto w-full max-w-2xl px-4 py-8">
	{#if loading}
		<div class="flex justify-center py-16 text-muted-foreground">
			<LoaderCircle class="size-6 animate-spin" />
		</div>
	{:else if error}
		<div class="rounded-md border border-destructive/40 bg-destructive/5 p-6 text-center text-sm text-destructive">
			{error}
		</div>
	{:else if post}
		<header class="mb-6 border-b pb-4">
			{#if post.hidden || post.visibility === 'private' || post.status === 'draft'}
				<p class="mb-3 rounded-lg bg-muted px-3 py-2 text-xs">
					{post.hidden
						? 'An admin of this site hid this post. Only you can see it.'
						: 'Only you can see this post.'}
				</p>
			{/if}
			{#if !media}{@render words(post)}{/if}
			<div class="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
				{#if profile?.avatar_url}
					<img src={proxied(profile.avatar_url)} alt="" class="size-5 rounded-full object-cover" />
				{/if}
				<span>{authorName}</span>
				<span aria-hidden="true">·</span>
				<time datetime={post.created_at}>{formatDate(post.created_at)}</time>
				{#if gist && gist.length > 400}
					<span aria-hidden="true">·</span>
					<span class="shrink-0">{gist.minutes} min read</span>
				{/if}
				<span class="ml-auto">
					<PostMenu
						{did}
						{localId}
						{instanceUrl}
						{href}
						hidden={!!post.hidden}
						onRemoved={() => goto('/home')}
					/>
				</span>
			</div>
		</header>

		{#if post.type === 'blog'}
			<PostText text={post.content ?? ''} type={format} class={large ? 'text-2xl leading-snug' : ''} {author} />
		{:else if media && post.media_urls}
			<!-- As wide as the screen of a phone. -->
			<div class="-mx-4 overflow-hidden sm:mx-0 sm:rounded-2xl">
				<PostMedia urls={post.media_urls} sizes={post.media_sizes} title={post.title} mode={post.display_mode} {author} />
			</div>
			<div class="mt-4">{@render words(post)}</div>
		{/if}

		{#if instanceUrl}
			<div id="comments" {@attach arrive}>
				<CommentThread postDid={did} postId={localId} hostBase={instanceUrl} />
			</div>
		{/if}
	{/if}
</article>
