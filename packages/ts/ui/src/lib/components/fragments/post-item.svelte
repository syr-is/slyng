<script lang="ts">
	// A post in a list. Short ones show in full, long ones can be opened up.
	import * as Avatar from '@slyng/ui/avatar';
	import { Button } from '@slyng/ui/button';
	import { EyeOff, Heart, MessageCircle } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';
	import { getAuth } from '@slyng/app-core/stores/auth.svelte';
	import { hasLiked, likePost, type FeedItem } from '@slyng/app-core/stores/feed.svelte';
	import type { Post } from '@slyng/app-core/stores/posts.svelte';
	import {
		resolveProfile,
		displayName,
		federatedHandle
	} from '@slyng/app-core/stores/profiles.svelte';
	import { proxied } from '@slyng/app-core/utils/proxy';
	import ProfileHoverCard from './profile-hover-card.svelte';
	import PostMedia from './posts/post-media.svelte';
	import PostMenu from './posts/post-menu.svelte';
	import PostText from './posts/post-text.svelte';

	const {
		post,
		did,
		instanceUrl
	}: {
		post: Post | FeedItem;
		did: string;
		instanceUrl?: string;
	} = $props();

	/** As high as the text may be before it is cut, in pixels. */
	const TALL = 420;

	const auth = getAuth();
	const profile = $derived(resolveProfile(did, instanceUrl));
	const name = $derived(displayName(profile, did));
	const handle = $derived(federatedHandle(profile, did));
	const author = $derived({ name, avatar: profile.avatar_url, time: post.created_at });

	const comments = $derived('comment_count' in post ? post.comment_count : null);
	// Set after pressing it, until the post comes anew.
	let heart = $derived({
		on: hasLiked(post),
		count: 'reaction_count' in post ? post.reaction_count : null
	});
	let liking = $state(false);

	let height = $state(0);
	let open = $state(false);
	const cut = $derived(!open && height > TALL);

	const href = $derived(
		`/p/${encodeURIComponent(did)}/${encodeURIComponent(post.local_id)}` +
			(instanceUrl ? `?instance=${encodeURIComponent(instanceUrl)}` : '')
	);
	const hidden = $derived('hidden' in post && !!post.hidden);

	function formatAgo(iso: string): string {
		const m = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
		if (m < 1) return 'just now';
		if (m < 60) return `${m}m ago`;
		const h = Math.floor(m / 60);
		if (h < 24) return `${h}h ago`;
		const d = Math.floor(h / 24);
		if (d < 30) return `${d}d ago`;
		return new Date(iso).toLocaleDateString(undefined, {
			year: 'numeric',
			month: 'short',
			day: 'numeric'
		});
	}

	async function like() {
		if (liking) return;
		liking = true;
		try {
			const on = await likePost(post);
			const { count } = heart;
			heart = { on, count: count === null ? null : Math.max(0, count + (on ? 1 : -1)) };
		} catch (err) {
			toast.error(err instanceof Error ? err.message : 'That did not work');
		}
		liking = false;
	}
</script>

<article class="rounded-2xl border border-border bg-card shadow-xs" aria-label="Post by {name}">
	<header class="flex items-center gap-3 px-4 pt-3">
		<ProfileHoverCard {did} {instanceUrl}>
			<Avatar.Root class="h-10 w-10 shrink-0">
				{#if profile.avatar_url}
					<Avatar.Image src={proxied(profile.avatar_url)} alt="" />
				{/if}
				<Avatar.Fallback class="text-xs">{name.slice(0, 2).toUpperCase()}</Avatar.Fallback>
			</Avatar.Root>
		</ProfileHoverCard>
		<div class="min-w-0 flex-1">
			<ProfileHoverCard {did} {instanceUrl} triggerClass="flex max-w-full cursor-pointer">
				<span class="truncate text-sm font-medium text-foreground hover:underline">{name}</span>
			</ProfileHoverCard>
			<p class="flex gap-1 text-xs text-muted-foreground">
				<span class="truncate">{handle}</span>
				<span aria-hidden="true">·</span>
				<a {href} class="shrink-0 hover:underline">
					<time datetime={post.created_at}>{formatAgo(post.created_at)}</time>
				</a>
			</p>
		</div>
		<PostMenu {did} localId={post.local_id} {instanceUrl} {href} {hidden} />
	</header>

	{#if hidden}
		<p class="mx-4 mt-2 flex items-center gap-2 rounded-lg bg-muted px-3 py-2 text-xs">
			<EyeOff class="size-4 shrink-0" /> An admin of this site hid this post. Only you can see it.
		</p>
	{/if}

	<div class="space-y-3 px-4 pt-2 pb-1">
		<div class="relative overflow-hidden" style={cut ? `max-height: ${TALL - 60}px` : undefined}>
			<div bind:clientHeight={height} class="space-y-1.5 text-sm">
				{#if post.title}
					<h3 class="text-base font-semibold [overflow-wrap:anywhere]">
						<a {href} class="hover:underline">{post.title}</a>
					</h3>
				{/if}
				{#if post.description}
					<PostText
						text={post.description}
						type="plain"
						class={post.content ? 'text-muted-foreground' : ''}
					/>
				{/if}
				{#if post.type === 'blog' && post.content}
					<PostText
						text={post.content}
						type={post.content_type === 'html' ? 'html' : 'markdown'}
						{author}
					/>
				{/if}
			</div>
			{#if cut}
				<div
					class="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-card"
				></div>
			{/if}
		</div>
		{#if height > TALL}
			<Button
				variant="link"
				size="sm"
				class="h-8 px-0 tap:h-11"
				aria-expanded={open}
				onclick={() => (open = !open)}>{open ? 'Show less' : 'Show more'}</Button
			>
		{/if}
	</div>
	{#if post.type === 'media' && post.media_urls?.length}
		<div class="pt-2 pb-1">
			<PostMedia
				urls={post.media_urls}
				sizes={post.media_sizes}
				title={post.title}
				mode={post.display_mode}
				{author}
			/>
		</div>
	{/if}

	<footer class="flex items-center gap-1 px-2 pb-2 text-muted-foreground">
		<Button
			variant="ghost"
			size="sm"
			class="h-9 rounded-full px-3 tap:h-11 {heart.on ? 'text-red-500 hover:text-red-500' : ''}"
			disabled={!auth.identity || liking}
			aria-pressed={heart.on}
			aria-label={heart.count ? `Like, ${heart.count} so far` : 'Like'}
			onclick={like}
		>
			<Heart class={heart.on ? 'fill-current' : ''} />
			{#if heart.count}<span class="tabular-nums">{heart.count}</span>{/if}
		</Button>
		<Button
			variant="ghost"
			size="sm"
			class="h-9 rounded-full px-3 tap:h-11"
			href="{href}#comments"
			aria-label={comments ? `Comments, ${comments} so far` : 'Comments'}
		>
			<MessageCircle />
			{#if comments}<span class="tabular-nums">{comments}</span>{/if}
		</Button>
	</footer>
</article>
