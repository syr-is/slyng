<script lang="ts">
	// Authoring shell for owned posts (P5). Handles both `/posts/new` and
	// `/posts/[did]/[id]/edit` (same component; route params via `$app/state`).
	// A draft row is created on mount for a new post so inline media uploads have
	// a post to hang under; Save/Publish patch it. Blog posts use the TipTap
	// <PostEditor> (Markdown body); media posts use an upload grid + display mode.
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto, replaceState } from '$app/navigation';
	import { getAuth } from '@slyng/app-core/stores/auth.svelte';
	import {
		createPost,
		updatePost,
		getOwnPost,
		uploadPostMedia,
		type OwnedPost
	} from '@slyng/app-core/upload/idp-post';
	import type { MediaSize } from '@slyng/types';
	import { proxied } from '@slyng/app-core/utils/proxy';
	import { toast } from 'svelte-sonner';
	import { Button } from '@slyng/ui/button';
	import { Input } from '@slyng/ui/input';
	import { ArrowLeft, LoaderCircle, Eye, Pencil, ImagePlus, X, FileText, Images, Play, LayoutGrid, GalleryHorizontal } from '@lucide/svelte';
	import ImageLightbox from '../fragments/image-lightbox.svelte';
	import PostEditor from '../fragments/post-editor/post-editor.svelte';
	import { captionOf, picturesIn } from '../fragments/posts/caption';

	const LOOKS = [
		{ swipe: false, name: 'Album', hint: 'All at once', icon: LayoutGrid },
		{ swipe: true, name: 'Swipe', hint: 'One after the other', icon: GalleryHorizontal }
	];

	const auth = getAuth();

	const editDid = $derived(page.params.did ? decodeURIComponent(page.params.did) : null);
	const editId = $derived(page.params.id ? decodeURIComponent(page.params.id) : null);
	const isEdit = $derived(!!(editDid && editId));

	let loading = $state(true);
	let saving = $state(false);
	let uploadingMedia = $state(false);
	let did = $state('');
	let localId = $state('');
	let type = $state<'blog' | 'media'>('blog');
	let title = $state('');
	let description = $state('');
	let visibility = $state<'public' | 'unlisted' | 'private'>('public');
	let content = $state(''); // markdown (blog) — the initial value loaded into the editor
	let mediaUrls = $state<string[]>([]);
	let mediaSizes: MediaSize[] = [];
	let displayMode = $state<'gallery' | 'masonry' | 'carousel' | 'cards'>('gallery');
	let status = $state<'draft' | 'completed'>('draft');
	let previewMode = $state(false);
	// Latest markdown from the editor's onChange. NOT $state — it must not feed
	// back into the editor's `content` prop (that would loop).
	let editorContent = '';
	let mediaInput = $state<HTMLInputElement | null>(null);

	/** What the media side got from the text, to take back if it is still the same. */
	let carried = { caption: '', urls: [] as string[] };
	let dragging = $state(false);
	let shown = $state<number | null>(null);

	/** Both sides keep what they have. An empty media side starts with what the text says and shows. */
	function switchTo(next: 'blog' | 'media'): void {
		if (next === type) return;
		if (next === 'media') {
			content = editorContent;
			previewMode = false;
			carried = {
				caption: description.trim() ? '' : captionOf(editorContent),
				urls: mediaUrls.length ? [] : picturesIn(editorContent)
			};
			if (carried.caption) description = carried.caption;
			if (carried.urls.length) mediaUrls = carried.urls;
		} else {
			// It would stand above the same text again.
			if (carried.caption && description === carried.caption) description = '';
			if (carried.urls.length && mediaUrls.join() === carried.urls.join()) mediaUrls = [];
			carried = { caption: '', urls: [] };
		}
		type = next;
	}

	function applyPost(p: OwnedPost): void {
		did = p.did;
		localId = p.local_id;
		type = p.type;
		title = p.title ?? '';
		description = p.description ?? '';
		visibility = p.visibility;
		content = p.content ?? '';
		editorContent = p.content ?? '';
		mediaUrls = p.media_urls ?? [];
		mediaSizes = p.media_sizes ?? [];
		displayMode = (p.display_mode as typeof displayMode) ?? 'gallery';
		status = p.status;
	}

	onMount(async () => {
		if (!auth.identity?.did) {
			toast.error('Sign in with a local account to write posts.');
			loading = false;
			return;
		}
		try {
			if (isEdit) {
				applyPost(await getOwnPost(editDid!, editId!));
			} else {
				const p = await createPost({
					type: 'blog',
					content_type: 'markdown',
					status: 'draft',
					visibility: 'public'
				});
				applyPost(p);
				// Point the URL at the draft so a refresh reloads it (no new draft).
				replaceState(
					`/posts/${encodeURIComponent(p.did)}/${encodeURIComponent(p.local_id)}/edit`,
					{}
				);
			}
		} catch (e) {
			toast.error(e instanceof Error ? e.message : 'Failed to load the post.');
		}
		loading = false;
	});

	async function save(publish: boolean): Promise<void> {
		if (!localId || saving) return;
		saving = true;
		try {
			const patch: Record<string, unknown> = {
				type,
				title,
				description,
				visibility,
				status: publish ? 'completed' : 'draft'
			};
			if (type === 'blog') {
				patch.content_type = 'markdown';
				patch.content = editorContent;
			} else {
				patch.media_urls = mediaUrls;
				patch.media_sizes = mediaSizes.filter(({ url }) => mediaUrls.includes(url));
				patch.display_mode = displayMode;
			}
			const p = await updatePost(did, localId, patch);
			// Not all of it: a saved post only has the side it was saved as.
			status = p.status;
			toast.success(publish ? 'Post published.' : 'Draft saved.');
			if (publish) goto(`/p/${encodeURIComponent(did)}/${encodeURIComponent(localId)}`);
		} catch (e) {
			toast.error(e instanceof Error ? e.message : "Couldn't save the post.");
		} finally {
			saving = false;
		}
	}

	async function addMedia(picked: Iterable<File>): Promise<void> {
		const files = [...picked].filter((file) => /^(image|video)\//.test(file.type));
		if (!files.length || !localId || uploadingMedia) return;
		uploadingMedia = true;
		try {
			for (const file of files) {
				const { url, size } = await uploadPostMedia(localId, file);
				if (size) mediaSizes.push(size);
				mediaUrls = [...mediaUrls, url];
			}
		} catch (err) {
			toast.error(err instanceof Error ? err.message : "Couldn't upload media.");
		} finally {
			uploadingMedia = false;
		}
	}

	function removeMedia(url: string): void {
		mediaUrls = mediaUrls.filter((u) => u !== url);
	}

	// Leave the composer → the author's posts feed (its parent). Deterministic
	// even on a deep-load, since the composer replaceState's its own URL and
	// `history.back()` could otherwise exit the app.
	function goBack(): void {
		if (did) goto(`/channels/@me/posts/${encodeURIComponent(did)}`);
		else history.back();
	}

	function isVideo(url: string): boolean {
		return /\.(mp4|webm|mov|m4v|ogv)(?:[?#]|$)/i.test(url);
	}
</script>

<div class="mx-auto flex h-full w-full max-w-3xl flex-col gap-4 p-4">
	{#if loading}
		<div class="flex flex-1 items-center justify-center text-muted-foreground">
			<LoaderCircle class="size-6 animate-spin" />
		</div>
	{:else if !localId}
		<div class="flex flex-1 flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
			<p>Posts can only be authored on a local account hosted by this instance.</p>
			<Button variant="outline" size="sm" onclick={() => goto('/channels/@me')}>
				<ArrowLeft class="mr-1 size-4" /> Back
			</Button>
		</div>
	{:else}
		<!-- Header: back + type toggle + status + actions -->
		<div class="flex flex-wrap items-center gap-2">
			<Button variant="ghost" size="icon" class="h-8 w-8 shrink-0" onclick={goBack} title="Back to posts" aria-label="Back to posts">
				<ArrowLeft class="size-4" />
			</Button>
			<div class="inline-flex overflow-hidden rounded-md border" role="group" aria-label="Post type">
				<button
					type="button"
					class="flex items-center gap-1.5 px-3 py-1.5 text-sm tap:h-11 {type === 'blog'
						? 'bg-primary text-primary-foreground'
						: 'bg-background text-muted-foreground hover:bg-muted'}"
					aria-pressed={type === 'blog'}
					onclick={() => switchTo('blog')}
				>
					<FileText class="size-4" /> Blog
				</button>
				<button
					type="button"
					class="flex items-center gap-1.5 px-3 py-1.5 text-sm tap:h-11 {type === 'media'
						? 'bg-primary text-primary-foreground'
						: 'bg-background text-muted-foreground hover:bg-muted'}"
					aria-pressed={type === 'media'}
					onclick={() => switchTo('media')}
				>
					<Images class="size-4" /> Media
				</button>
			</div>

			<span
				class="rounded-full border px-2 py-0.5 text-xs {status === 'completed'
					? 'border-primary/40 text-primary'
					: 'text-muted-foreground'}"
			>
				{status === 'completed' ? 'Published' : 'Draft'}
			</span>

			<div class="ml-auto flex items-center gap-2">
				<select
					bind:value={visibility}
					class="h-9 rounded-md border bg-background px-2 text-sm"
					aria-label="Visibility"
				>
					<option value="public">Public</option>
					<option value="unlisted">Unlisted</option>
					<option value="private">Private</option>
				</select>
				<Button variant="outline" size="sm" disabled={saving} onclick={() => save(false)}>
					{#if saving}<LoaderCircle class="mr-1 size-4 animate-spin" />{/if}
					Save draft
				</Button>
				<Button size="sm" disabled={saving} onclick={() => save(true)}>
					{status === 'completed' ? 'Update' : 'Publish'}
				</Button>
			</div>
		</div>

		<!-- Title + description -->
		<Input bind:value={title} placeholder="Title" class="text-lg font-semibold" />
		{#if type === 'blog'}
			<Input
				bind:value={description}
				placeholder="Short description (optional)"
				aria-label="Short description"
			/>
		{:else}
			<textarea
				bind:value={description}
				rows="2"
				placeholder="Say something about it (optional)"
				aria-label="Caption"
				class="field-sizing-content max-h-72 min-h-16 w-full resize-none rounded-md border border-input bg-transparent px-3 py-2 text-base outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring md:text-sm"
			></textarea>
		{/if}

		{#if type === 'blog'}
			<!-- Blog body: TipTap editor with a Preview/Edit toggle -->
			<div class="flex min-h-[24rem] flex-1 flex-col overflow-hidden rounded-md border">
				<PostEditor
					{content}
					editable={!previewMode}
					postId={localId}
					onChange={(md) => (editorContent = md)}
				>
					{#snippet toolbarEnd()}
						<button
							type="button"
							class="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
							onclick={() => (previewMode = !previewMode)}
						>
							{#if previewMode}
								<Pencil class="size-3.5" /> Edit
							{:else}
								<Eye class="size-3.5" /> Preview
							{/if}
						</button>
					{/snippet}
				</PostEditor>
			</div>
		{:else}
			<!-- Media post: what is in it, with a place to add more -->
			<section
				aria-label="Pictures and videos"
				class="rounded-2xl border bg-card p-3 transition-colors sm:p-4 {dragging
					? 'border-primary bg-accent/40'
					: ''}"
				ondragover={(e) => {
					if (!e.dataTransfer?.types.includes('Files')) return;
					e.preventDefault();
					dragging = true;
				}}
				ondragleave={(e) => {
					if (!e.currentTarget.contains(e.relatedTarget as Node | null)) dragging = false;
				}}
				ondrop={(e) => {
					e.preventDefault();
					dragging = false;
					void addMedia(e.dataTransfer?.files ?? []);
				}}
			>
				<div class="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
					{#each mediaUrls as url, i (url)}
						<div class="group relative aspect-square overflow-hidden rounded-xl bg-muted">
							<button
								type="button"
								class="block size-full cursor-zoom-in outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
								aria-label="Show {isVideo(url) ? 'video' : 'picture'} {i + 1} large"
								onclick={() => (shown = i)}
							>
								{#if isVideo(url)}
									<!-- svelte-ignore a11y_media_has_caption -->
									<video
										src={proxied(url)}
										class="size-full object-cover"
										muted
										playsinline
										preload="metadata"
									></video>
									<Play class="absolute inset-0 m-auto size-8 fill-white text-white drop-shadow" />
								{:else}
									<img src={proxied(url)} alt="" class="size-full object-cover" loading="lazy" />
								{/if}
							</button>
							<button
								type="button"
								class="absolute top-1.5 right-1.5 flex size-8 items-center justify-center rounded-full bg-black/60 text-white opacity-0 transition-opacity outline-none group-hover:opacity-100 hover:bg-black/80 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-white tap:size-10 tap:opacity-100"
								aria-label="Remove {isVideo(url) ? 'video' : 'picture'} {i + 1}"
								onclick={() => removeMedia(url)}
							>
								<X class="size-4" />
							</button>
						</div>
					{/each}
					<button
						type="button"
						class="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed text-sm text-muted-foreground transition-colors outline-none hover:border-foreground/40 hover:bg-accent/50 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 {mediaUrls.length
							? 'aspect-square'
							: 'col-span-full min-h-56'}"
						disabled={uploadingMedia}
						onclick={() => mediaInput?.click()}
					>
						{#if uploadingMedia}
							<LoaderCircle class="size-6 animate-spin" /> Uploading…
						{:else}
							<ImagePlus class="size-6" />
							{mediaUrls.length ? 'Add more' : 'Add pictures or videos'}
							{#if !mediaUrls.length}
								<span class="text-xs tap:hidden">You can also drop them here</span>
							{/if}
						{/if}
					</button>
				</div>
				<input
					bind:this={mediaInput}
					type="file"
					accept="image/*,video/*"
					multiple
					class="hidden"
					aria-label="Pictures and videos"
					onchange={(e) => {
						const files = [...(e.currentTarget.files ?? [])];
						e.currentTarget.value = '';
						void addMedia(files);
					}}
				/>
				{#if mediaUrls.length > 1}
					<fieldset class="mt-4">
						<legend class="mb-2 text-sm text-muted-foreground">Show them as</legend>
						<div class="grid grid-cols-2 gap-2 sm:max-w-md">
							{#each LOOKS as { swipe, name, hint, icon: Icon } (name)}
								{@const on = (displayMode === 'carousel') === swipe}
								<button
									type="button"
									aria-pressed={on}
									class="flex items-center gap-3 rounded-xl border p-3 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring {on
										? 'border-primary bg-accent/60'
										: 'hover:bg-accent/40'}"
									onclick={() => (displayMode = swipe ? 'carousel' : 'gallery')}
								>
									<Icon class="size-5 shrink-0 text-muted-foreground" />
									<span class="min-w-0">
										<span class="block text-sm font-medium">{name}</span>
										<span class="block text-xs text-muted-foreground">{hint}</span>
									</span>
								</button>
							{/each}
						</div>
					</fieldset>
				{/if}
			</section>
			{#if shown !== null && mediaUrls.length}
				<ImageLightbox
					open
					items={mediaUrls.map((url) => ({
						url,
						filename: url.split(/[?#]/)[0].split('/').pop() ?? 'Picture',
						mime_type: isVideo(url) ? 'video/*' : 'image/*'
					}))}
					startIndex={shown}
					onClose={() => (shown = null)}
				/>
			{/if}
		{/if}
	{/if}
</div>
