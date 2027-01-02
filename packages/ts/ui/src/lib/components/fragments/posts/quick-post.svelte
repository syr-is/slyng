<script lang="ts">
	// A short post, written right above the feed.
	import * as Avatar from '@slyng/ui/avatar';
	import { Button } from '@slyng/ui/button';
	import { getAuth } from '@slyng/app-core/stores/auth.svelte';
	import { getInstance, loadInstanceLimits } from '@slyng/app-core/stores/instance.svelte';
	import { displayName, resolveProfile } from '@slyng/app-core/stores/profiles.svelte';
	import {
		createPost,
		deletePost,
		updatePost,
		uploadPostMedia
	} from '@slyng/app-core/upload/idp-post';
	import { isLocalIdentity } from '@slyng/app-core/upload/idp-upload';
	import { originHost, proxied } from '@slyng/app-core/utils/proxy';
	import { ImagePlus, LoaderCircle, SquarePen, X } from '@lucide/svelte';
	import { MAX_QUICK_POST } from '@slyng/types';
	import { onDestroy, onMount, tick } from 'svelte';
	import { toast } from 'svelte-sonner';
	import {
		pickedText,
		prepareSuggestions,
		suggest,
		withMentions,
		type Picked,
		type Suggestion
	} from './people';
	import SuggestionList from './suggestion-list.svelte';

	const { onPosted }: { onPosted?: (post: { did: string; local_id: string }) => void } = $props();

	const MAX_PICTURES = 10;
	const TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
	const id = $props.id();

	const auth = getAuth();
	const instance = getInstance();
	const profile = $derived(
		resolveProfile(auth.identity?.did ?? '', auth.identity?.syr_instance_url)
	);
	const name = $derived(displayName(profile, auth.identity?.did ?? ''));

	let local = $state<boolean | null>(null);
	let text = $state('');
	let picked = $state<Picked[]>([]);
	let pictures = $state<{ file: File; url: string }[]>([]);
	let posting = $state(false);
	let area = $state<HTMLTextAreaElement | null>(null);
	let input = $state<HTMLInputElement | null>(null);

	let items = $state<Suggestion[]>([]);
	let index = $state(0);
	/** What is being typed: where its sign is, and where the caret. */
	let typing: { from: number; to: number } | null = null;
	let asked = 0;

	const length = $derived([...text.trim()].length);
	const left = $derived(MAX_QUICK_POST - length);
	const ready = $derived(!posting && left >= 0 && (length > 0 || pictures.length > 0));

	onMount(async () => {
		void loadInstanceLimits();
		local = await isLocalIdentity(auth.identity?.syr_instance_url);
	});
	onDestroy(() => pictures.forEach(({ url }) => URL.revokeObjectURL(url)));

	// ── Suggestions ──

	async function look() {
		const ask = ++asked;
		const to = area?.selectionStart ?? 0;
		const found =
			area?.selectionEnd === to
				? text.slice(0, to).match(/(?<![\p{L}\p{M}\p{N}_/#&@])([@#])([\p{L}\p{M}\p{N}_.-]{0,50})$/u)
				: null;
		if (!found || found.index === undefined || (found[1] === '#' && !found[2])) return close();
		const list = await suggest(found[1], found[2]).catch(() => []);
		if (ask !== asked) return;
		typing = { from: found.index, to };
		items = list;
		index = 0;
	}

	function close() {
		asked++;
		items = [];
		typing = null;
	}

	async function pick(item: Suggestion) {
		if (!typing) return;
		const { from, to } = typing;
		let written = '';
		if (item.kind === 'tag') written = `#${item.tag}`;
		else {
			written = pickedText(item, picked);
			if (!picked.some((p) => p.text === written)) {
				picked.push({ text: written, did: item.did, site: item.site });
			}
		}
		text = `${text.slice(0, from)}${written} ${text.slice(to).replace(/^ /, '')}`;
		close();
		await tick();
		area?.focus();
		area?.setSelectionRange(from + written.length + 1, from + written.length + 1);
	}

	function onKey(e: KeyboardEvent) {
		if (e.isComposing) return;
		if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
			e.preventDefault();
			void post();
			return;
		}
		if (!items.length) return;
		if (e.key === 'ArrowDown') index = (index + 1) % items.length;
		else if (e.key === 'ArrowUp') index = (index - 1 + items.length) % items.length;
		else if (e.key === 'Enter' || e.key === 'Tab') void pick(items[index]);
		else if (e.key === 'Escape') close();
		else return;
		e.preventDefault();
	}

	// ── Pictures ──

	function add(files: File[]) {
		const most = Math.min(50, instance.limits?.max_file_size_mb ?? 50);
		for (const file of files) {
			if (!TYPES.includes(file.type)) toast.error(`${file.name} isn't a picture that works here`);
			else if (file.size > most * 1024 * 1024) toast.error(`${file.name} is larger than ${most} MB`);
			else if (pictures.length >= MAX_PICTURES) {
				toast.error(`A post can have up to ${MAX_PICTURES} pictures`);
				return;
			} else pictures.push({ file, url: URL.createObjectURL(file) });
		}
	}

	function drop(url: string) {
		URL.revokeObjectURL(url);
		pictures = pictures.filter((p) => p.url !== url);
	}

	function onPaste(e: ClipboardEvent) {
		const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'));
		if (!files.length) return;
		e.preventDefault();
		add(files);
	}

	// ── Posting ──

	async function post() {
		if (!ready) return;
		posting = true;
		close();
		try {
			const body = withMentions(text.trim(), picked);
			const made = pictures.length ? await withPictures(body) : await createPost({
				type: 'blog',
				content_type: 'markdown',
				// A single line break would be lost in Markdown.
				content: body.replace(/([^\n])\n(?=[^\n])/g, '$1  \n'),
				visibility: 'public',
				status: 'completed'
			});
			text = '';
			picked = [];
			pictures.forEach(({ url }) => URL.revokeObjectURL(url));
			pictures = [];
			onPosted?.(made);
		} catch (err) {
			toast.error(err instanceof Error ? err.message : "Couldn't post that");
		}
		posting = false;
	}

	/** Files need a post to belong to, so it starts as a draft, which goes again if anything fails. */
	async function withPictures(description: string) {
		const draft = await createPost({
			type: 'media',
			display_mode: 'gallery',
			visibility: 'private',
			status: 'draft'
		});
		try {
			const media = [];
			for (const { file } of pictures) media.push(await uploadPostMedia(draft.local_id, file));
			return await updatePost(draft.did, draft.local_id, {
				type: 'media',
				media_urls: media.map(({ url }) => url),
				media_sizes: media.flatMap(({ size }) => size ?? []),
				description,
				visibility: 'public',
				status: 'completed'
			});
		} catch (err) {
			const remove = () => deletePost(draft.did, draft.local_id);
			await remove().catch(() => new Promise((r) => setTimeout(r, 1500)).then(remove)).catch(() => {});
			throw err;
		}
	}
</script>

{#if local}
	<section
		aria-label="Write a post"
		class="rounded-2xl border border-border bg-card p-3 shadow-xs sm:p-4"
	>
		<div class="flex gap-3">
			<Avatar.Root class="hidden h-10 w-10 shrink-0 sm:flex">
				{#if profile.avatar_url}<Avatar.Image src={proxied(profile.avatar_url)} alt="" />{/if}
				<Avatar.Fallback class="text-xs">{name.slice(0, 2).toUpperCase()}</Avatar.Fallback>
			</Avatar.Root>
			<div class="relative min-w-0 flex-1">
				<textarea
					bind:this={area}
					bind:value={text}
					rows="2"
					placeholder="What's new?"
					aria-label="Your post"
					aria-describedby="{id}-left"
					aria-autocomplete="list"
					aria-controls={items.length ? `${id}-list` : undefined}
					aria-activedescendant={items.length ? `${id}-list-${index}` : undefined}
					disabled={posting}
					class="field-sizing-content max-h-72 min-h-14 w-full resize-none bg-transparent px-1 py-1.5 text-base outline-none placeholder:text-muted-foreground"
					onfocus={prepareSuggestions}
					oninput={look}
					onclick={look}
					onkeydown={onKey}
					onblur={close}
					onpaste={onPaste}
				></textarea>
				{#if items.length}
					<div class="absolute inset-x-0 top-full z-30 max-w-sm">
						<SuggestionList
							id="{id}-list"
							{items}
							{index}
							onPick={pick}
							onPoint={(i) => (index = i)}
						/>
					</div>
				{/if}
			</div>
		</div>

		{#if pictures.length}
			<ul class="mt-2 flex flex-wrap gap-2" aria-label="Pictures">
				{#each pictures as { file, url } (url)}
					<li class="relative">
						<img src={url} alt={file.name} class="size-20 rounded-xl object-cover" />
						<button
							type="button"
							class="absolute -top-2 -right-2 flex size-7 items-center justify-center rounded-full border bg-background shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-ring tap:size-9"
							aria-label="Remove {file.name}"
							disabled={posting}
							onclick={() => drop(url)}
						>
							<X class="size-4" />
						</button>
					</li>
				{/each}
			</ul>
		{/if}

		<div class="mt-2 flex items-center gap-1">
			<Button
				variant="ghost"
				size="icon"
				class="rounded-full tap:size-11"
				aria-label="Add pictures"
				disabled={posting}
				onclick={() => input?.click()}
			>
				<ImagePlus />
			</Button>
			<input
				bind:this={input}
				type="file"
				accept={TYPES.join(',')}
				multiple
				class="hidden"
				aria-label="Pictures"
				onchange={(e) => {
					add([...(e.currentTarget.files ?? [])]);
					e.currentTarget.value = '';
				}}
			/>
			<Button variant="ghost" size="sm" class="rounded-full tap:h-11" href="/posts/new">
				<SquarePen />
				<span>Write more</span>
			</Button>
			<span
				id="{id}-left"
				class="ml-auto px-2 text-xs tabular-nums {left < 0
					? 'font-medium text-destructive'
					: 'text-muted-foreground'}"
			>
				{left}<span class="sr-only"> characters left</span>
			</span>
			<Button size="sm" class="h-9 rounded-full px-4 tap:h-11" disabled={!ready} onclick={post}>
				{#if posting}<LoaderCircle class="animate-spin" />{/if}
				Post
			</Button>
		</div>
	</section>
{:else if local === false}
	<p class="rounded-2xl border border-border bg-card p-4 text-sm text-muted-foreground">
		Your account is on {originHost(auth.identity?.syr_instance_url)}, so that's where you write posts.
		You can read, like and comment on everything here.
	</p>
{/if}
