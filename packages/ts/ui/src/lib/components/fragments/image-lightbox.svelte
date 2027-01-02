<script lang="ts">
	// Pictures and videos over the whole window, with the others of the same message
	// or post below. Zooms with the wheel, two fingers or a press.
	import { untrack } from 'svelte';
	import * as Avatar from '@slyng/ui/avatar';
	import * as Dialog from '@slyng/ui/dialog';
	import {
		ArrowLeft,
		ArrowRight,
		Download,
		ExternalLink,
		LoaderCircle,
		Play,
		X,
		ZoomIn,
		ZoomOut
	} from '@lucide/svelte';
	import { toast } from 'svelte-sonner';
	import { proxied } from '@slyng/app-core/utils/proxy';
	import SafeMedia from './safe-media.svelte';

	interface LightboxItem {
		url: string;
		filename: string;
		mime_type: string;
	}

	const {
		open,
		items,
		startIndex = 0,
		author,
		onClose
	}: {
		open: boolean;
		items: LightboxItem[];
		startIndex?: number;
		/** Who it is from, and when. */
		author?: { name: string; avatar?: string | null; time?: string };
		onClose: () => void;
	} = $props();

	const MAX_ZOOM = 6;

	let index = $state(untrack(() => startIndex));
	// Someone may delete the message or a file of it while it is open.
	const at = $derived(Math.min(index, items.length - 1));
	const current = $derived(items[at]);
	const isVideo = (item?: LightboxItem) => !!item?.mime_type.startsWith('video/');

	let strip = $state<HTMLDivElement | null>(null);
	let stage = $state<HTMLDivElement | null>(null);
	let zoom = $state(1);
	let x = $state(0);
	let y = $state(0);
	let touching = $state(false);
	let saving = $state(false);

	function show(to: number) {
		if (to < 0 || to >= items.length) return;
		index = to;
		reset();
	}
	function reset() {
		zoom = 1;
		x = 0;
		y = 0;
	}

	$effect(() => {
		strip?.children[at]?.scrollIntoView({ block: 'nearest', inline: 'center' });
	});

	/** Zooms so that what is at this place stays there. */
	function zoomTo(to: number, clientX?: number, clientY?: number) {
		const next = Math.min(MAX_ZOOM, Math.max(1, to));
		if (!stage || next === 1) return reset();
		const box = stage.getBoundingClientRect();
		const px = (clientX ?? box.left + box.width / 2) - box.left - box.width / 2;
		const py = (clientY ?? box.top + box.height / 2) - box.top - box.height / 2;
		x = px - ((px - x) * next) / zoom;
		y = py - ((py - y) * next) / zoom;
		zoom = next;
		keepInside();
	}
	function keepInside() {
		if (!stage) return;
		const wide = (stage.clientWidth * (zoom - 1)) / 2;
		const high = (stage.clientHeight * (zoom - 1)) / 2;
		x = Math.min(wide, Math.max(-wide, x));
		y = Math.min(high, Math.max(-high, y));
	}

	// ── Fingers and mouse ──
	// Not $state: only the handlers below read it.
	const pointers = new Map<number, { x: number; y: number }>();
	let start = { x: 0, y: 0, apart: 0, zoom: 1, moved: false };

	const apart = () => {
		const [a, b] = [...pointers.values()];
		return b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
	};
	function down(e: PointerEvent) {
		if (isVideo(current) || e.button !== 0) return;
		stage?.setPointerCapture(e.pointerId);
		const first = pointers.size === 0;
		pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
		if (first) start = { x: e.clientX, y: e.clientY, apart: 0, zoom, moved: false };
		else start = { ...start, apart: apart(), zoom, moved: true };
		touching = true;
	}
	function move(e: PointerEvent) {
		const before = pointers.get(e.pointerId);
		if (!before) return;
		pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
		if (pointers.size > 1) {
			const [a, b] = [...pointers.values()];
			if (start.apart) {
				zoomTo((start.zoom * apart()) / start.apart, (a.x + b.x) / 2, (a.y + b.y) / 2);
			}
			return;
		}
		if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 8) start.moved = true;
		if (!start.moved) return;
		if (zoom > 1) {
			x += e.clientX - before.x;
			y += e.clientY - before.y;
			keepInside();
		} else if (!start.apart && items.length > 1) x = e.clientX - start.x;
	}
	function up(e: PointerEvent) {
		if (!pointers.delete(e.pointerId) || pointers.size) return;
		touching = false;
		if (zoom > 1 && start.moved) return;
		if (start.moved) {
			const far = start.apart || e.type === 'pointercancel' ? 0 : e.clientX - start.x;
			reset();
			if (Math.abs(far) > 60) show(at + (far < 0 ? 1 : -1));
			return;
		}
		if (e.type === 'pointercancel') return;
		const hit = document
			.elementsFromPoint(e.clientX, e.clientY)
			.some((el) => el.hasAttribute('data-picture'));
		if (!hit) onClose();
		else if (zoom > 1) reset();
		else zoomTo(2.5, e.clientX, e.clientY);
	}
	function wheel(e: WheelEvent) {
		if (isVideo(current)) return;
		e.preventDefault();
		zoomTo(zoom * Math.exp(-e.deltaY / 300), e.clientX, e.clientY);
	}
	/** Svelte's own wheel listeners can't keep the page from scrolling. */
	function wheels(el: HTMLElement) {
		el.addEventListener('wheel', wheel, { passive: false });
		return () => el.removeEventListener('wheel', wheel);
	}

	function onKey(e: KeyboardEvent) {
		// A video has its own use for them.
		if (!open || e.target instanceof HTMLVideoElement) return;
		if (e.key === 'ArrowLeft') show(at - 1);
		else if (e.key === 'ArrowRight') show(at + 1);
		else if (e.key === '+' || e.key === '=') zoomTo(zoom * 1.5);
		else if (e.key === '-') zoomTo(zoom / 1.5);
	}

	async function save() {
		if (!current || saving) return;
		saving = true;
		try {
			const res = await fetch(proxied(current.url));
			if (!res.ok) throw new Error("Couldn't download this file");
			const blob = await res.blob();
			const url = URL.createObjectURL(blob);
			const link = document.createElement('a');
			link.href = url;
			const ending = /\.\w{2,5}$/.test(current.filename)
				? ''
				: `.${(blob.type.split('/')[1] ?? 'bin').split(/[+;]/)[0]}`;
			link.download = current.filename + ending;
			link.click();
			setTimeout(() => URL.revokeObjectURL(url), 60_000);
		} catch (err) {
			toast.error(err instanceof Error ? err.message : "Couldn't download this file");
		}
		saving = false;
	}

	const tool =
		'flex size-9 items-center justify-center rounded-lg text-white/80 outline-none hover:bg-white/15 hover:text-white focus-visible:ring-2 focus-visible:ring-white tap:size-11 disabled:opacity-50';
	const box = 'rounded-xl border border-white/15 bg-neutral-900/80 backdrop-blur-sm';
</script>

<svelte:window onkeydown={onKey} />

<Dialog.Root {open} onOpenChange={(v) => { if (!v) onClose(); }}>
	<Dialog.Content
		showCloseButton={false}
		class="fixed inset-0 top-0 left-0 z-50 flex h-[100dvh] max-h-[100dvh] w-full max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-none border-0 bg-black/90 p-0 text-white shadow-none sm:max-w-none"
	>
		{#if current}
			<header
				class="z-10 flex shrink-0 items-center gap-3 px-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 sm:px-5"
			>
				{#if author}
					<Avatar.Root class="size-10 shrink-0">
						{#if author.avatar}<Avatar.Image src={proxied(author.avatar)} alt="" />{/if}
						<Avatar.Fallback class="text-xs text-foreground"
							>{author.name.slice(0, 2).toUpperCase()}</Avatar.Fallback
						>
					</Avatar.Root>
				{/if}
				<div class="min-w-0 flex-1">
					<Dialog.Title class="truncate text-sm leading-tight font-semibold">
						{author?.name ?? current.filename}
					</Dialog.Title>
					<p class="truncate text-xs text-white/60">
						{#if items.length > 1}{at + 1} of {items.length}{author?.time ? ' · ' : ''}{/if}
						{#if author?.time}{new Date(author.time).toLocaleString([], {
								dateStyle: 'medium',
								timeStyle: 'short'
							})}{/if}
					</p>
				</div>
				<div class="flex items-center p-0.5 {box}">
					{#if !isVideo(current)}
						<button
							type="button"
							class="{tool} tap:hidden"
							aria-label={zoom > 1 ? 'Zoom out' : 'Zoom in'}
							title={zoom > 1 ? 'Zoom out' : 'Zoom in'}
							onclick={() => (zoom > 1 ? reset() : zoomTo(2.5))}
						>
							{#if zoom > 1}<ZoomOut class="size-5" />{:else}<ZoomIn class="size-5" />{/if}
						</button>
					{/if}
					<button
						type="button"
						class={tool}
						aria-label="Download"
						title="Download"
						disabled={saving}
						onclick={save}
					>
						{#if saving}<LoaderCircle class="size-5 animate-spin" />{:else}<Download
								class="size-5"
							/>{/if}
					</button>
					{#if !current.url.startsWith('blob:')}
						<a
							class={tool}
							href={proxied(current.url)}
							target="_blank"
							rel="noopener noreferrer"
							aria-label="Open in a new tab"
							title="Open in a new tab"
						>
							<ExternalLink class="size-5" />
						</a>
					{/if}
				</div>
				<div class="p-0.5 {box}">
					<button type="button" class={tool} aria-label="Close" title="Close" onclick={onClose}>
						<X class="size-5" />
					</button>
				</div>
			</header>

			<div class="relative min-h-0 flex-1 overflow-hidden">
				<!-- The buttons and keys above do the same. -->
				<!-- svelte-ignore a11y_no_static_element_interactions -->
				<div
					bind:this={stage}
					class="absolute inset-0 flex touch-none items-center justify-center px-2 select-none sm:px-20"
					onpointerdown={down}
					onpointermove={move}
					onpointerup={up}
					onpointercancel={up}
					{@attach wheels}
				>
					{#key `${at} ${current.url}`}
						<div
							class="flex size-full items-center justify-center {touching
								? ''
								: 'transition-transform duration-150 motion-reduce:transition-none'}"
							style="transform: translate({x}px, {y}px) scale({zoom})"
						>
							<div
								data-picture
								class="flex max-h-full max-w-full min-h-0 items-center justify-center {isVideo(current)
									? ''
									: zoom > 1
										? 'cursor-grab active:cursor-grabbing'
										: 'cursor-zoom-in'}"
							>
								<SafeMedia
									src={current.url}
									alt={current.filename}
									as={isVideo(current) ? 'video' : 'img'}
									videoControls
									videoAutoplay
									videoMuted={false}
									class="max-h-[calc(100dvh-11rem)] max-w-full rounded-md object-contain"
								/>
							</div>
						</div>
					{/key}
				</div>

				{#if at > 0}
					<button
						type="button"
						class="absolute top-1/2 left-3 z-10 -translate-y-1/2 sm:left-5 {tool} {box} tap:hidden"
						onclick={() => show(at - 1)}
						aria-label="Previous"
					>
						<ArrowLeft class="size-5" />
					</button>
				{/if}
				{#if at < items.length - 1}
					<button
						type="button"
						class="absolute top-1/2 right-3 z-10 -translate-y-1/2 sm:right-5 {tool} {box} tap:hidden"
						onclick={() => show(at + 1)}
						aria-label="Next"
					>
						<ArrowRight class="size-5" />
					</button>
				{/if}
			</div>

			<footer
				class="z-10 flex min-h-20 shrink-0 items-center justify-center px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
			>
				{#if items.length > 1}
					<div
						bind:this={strip}
						class="flex max-w-full gap-1.5 overflow-x-auto p-1"
						role="group"
						aria-label="All of them"
					>
						{#each items as item, i (`${i} ${item.url}`)}
							<button
								type="button"
								class="relative size-12 shrink-0 overflow-hidden rounded-lg bg-white/10 transition-opacity outline-none focus-visible:ring-2 focus-visible:ring-white {i ===
								at
									? 'ring-2 ring-white'
									: 'opacity-50 hover:opacity-100'}"
								aria-label="{isVideo(item) ? 'Video' : 'Picture'} {i + 1}"
								aria-current={i === at}
								onclick={() => show(i)}
							>
								{#if isVideo(item)}
									<!-- svelte-ignore a11y_media_has_caption -->
									<video
										src={proxied(item.url)}
										muted
										playsinline
										preload="metadata"
										class="size-full object-cover"
									></video>
									<Play class="absolute inset-0 m-auto size-4 fill-white text-white" />
								{:else}
									<img
										src={proxied(item.url)}
										alt=""
										draggable={false}
										class="size-full object-cover"
									/>
								{/if}
							</button>
						{/each}
					</div>
				{/if}
			</footer>
		{/if}
	</Dialog.Content>
</Dialog.Root>
