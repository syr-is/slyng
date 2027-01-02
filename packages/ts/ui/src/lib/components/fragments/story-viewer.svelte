<script lang="ts">
	import { untrack } from 'svelte';
	import * as Dialog from '@slyng/ui/dialog';
	import * as Avatar from '@slyng/ui/avatar';
	import {
		ChevronLeft,
		ChevronRight,
		Globe,
		LoaderCircle,
		Pause,
		Play,
		Star,
		Users,
		Volume2,
		VolumeX,
		X
	} from '@lucide/svelte';
	import {
		resolveProfile,
		displayName,
		federatedHandle
	} from '@slyng/app-core/stores/profiles.svelte';
	import {
		hasStories,
		resolveStories,
		storyMedia,
		type StorySlide
	} from '@slyng/app-core/stores/stories.svelte';
	import { proxied } from '@slyng/app-core/utils/proxy';
	import { audienceLabel } from './story-audiences';

	type Author = { did: string; instanceUrl?: string };

	const PICTURE_MS = 5000;
	/** From here on a press is a hold, which pauses and doesn't move on. */
	const HOLD_MS = 250;
	/** How far a finger moves before it is a swipe, and before the swipe counts. */
	const SWIPE_FROM = 10;
	const SWIPE_ACROSS = 60;
	const SWIPE_DOWN = 110;

	const {
		open,
		did,
		instanceUrl,
		queue,
		onClose
	}: {
		open: boolean;
		did: string;
		instanceUrl?: string;
		/** Everyone to go through, with `did` among them. As it is on opening. */
		queue?: Author[];
		onClose: () => void;
	} = $props();

	// Effects below start right away, so what they set comes first.
	let media = $state.raw<{ id: string; src: string } | null>(null);
	let ready = $state(false);
	let failed = $state(false);
	let muted = $state(true);
	let video = $state<HTMLVideoElement>();
	let elapsed = 0;
	let progress = $state(0);

	let paused = $state(false);
	let pressed = $state(false);
	let held = $state(false);
	let drag = $state.raw<{ x: number; y: number } | null>(null);
	let start: { id: number; x: number; y: number } | null = null;
	let holding: ReturnType<typeof setTimeout> | undefined;
	/** Whether the press was more than a tap, so the click after it does nothing. */
	let spent = false;

	// ── Whose stories, and which one ──

	let people = $state.raw<Author[]>([]);
	let at = $state(0);
	let slideId = $state<string | null>(null);
	/** Where to be when the slide isn't there: on opening, or after it was taken down. */
	let place = $state(0);

	$effect.pre(() => {
		if (!open) return;
		void did;
		untrack(() => {
			const found = queue?.findIndex((p) => p.did === did) ?? -1;
			people = found >= 0 ? queue! : [{ did, instanceUrl }];
			at = Math.max(0, found);
			slideId = null;
			place = 0;
			media = null;
			paused = false;
			release();
		});
	});

	const who = $derived(people[at] ?? { did, instanceUrl });
	const profile = $derived(resolveProfile(who.did, who.instanceUrl));
	const name = $derived(displayName(profile, who.did));
	const handle = $derived(federatedHandle(profile, who.did));
	const stories = $derived(resolveStories(who.did, who.instanceUrl));
	const slides = $derived(stories.slides);
	const index = $derived.by(() => {
		const found = slides.findIndex((s) => s.id === slideId);
		return found >= 0 ? found : Math.max(0, Math.min(place, slides.length - 1));
	});
	const slide = $derived<StorySlide | undefined>(slides[index]);
	const isVideo = $derived(!!slide?.mime_type.startsWith('video/'));

	/** The closest person in that direction who still has a story. */
	function neighbour(step: 1 | -1): number {
		for (let i = at + step; i >= 0 && i < people.length; i += step) {
			if (hasStories(people[i].did)) return i;
		}
		return -1;
	}
	const before = $derived(neighbour(-1));
	const after = $derived(neighbour(1));

	function goTo(person: number, from: 'start' | 'end' = 'start') {
		at = person;
		slideId = null;
		place = from === 'start' ? 0 : Infinity;
		paused = false;
	}
	function next() {
		if (index < slides.length - 1) slideId = slides[index + 1].id;
		else if (after >= 0) goTo(after);
		else onClose();
	}
	function previous() {
		if (index > 0) slideId = slides[index - 1].id;
		else if (before >= 0) goTo(before, 'end');
		else restart();
	}
	function restart() {
		elapsed = 0;
		progress = 0;
		if (video) video.currentTime = 0;
	}

	// Taken down, expired or not for you any more, while it was open.
	$effect(() => {
		if (open && !slide && !stories.loading) untrack(next);
	});

	// ── The picture or video ──

	// Links are renewed while this is open. A video would start over with the
	// new one, so a slide keeps the one it began with for as long as it works.
	$effect.pre(() => {
		if (!slide || media?.id === slide.id) return;
		slideId = slide.id;
		place = index;
		media = { id: slide.id, src: storyMedia(slide) };
		ready = false;
		failed = false;
		elapsed = 0;
		progress = 0;
	});
	function renewMedia() {
		if (!slide) return;
		const src = storyMedia(slide);
		if (media?.src !== src) {
			media = { id: slide.id, src };
		} else {
			failed = true;
			ready = true;
		}
	}

	// The one after this is there by the time it is its turn.
	$effect(() => {
		if (!open || !ready) return;
		const coming =
			slides[index + 1] ?? (after >= 0 ? resolveStories(people[after].did).slides[0] : undefined);
		if (coming?.mime_type.startsWith('image/')) new Image().src = storyMedia(coming);
	});

	// ── Time ──

	const running = $derived(open && !paused && !pressed);

	$effect(() => {
		if (!running || !ready || (isVideo && !failed)) return;
		let last = performance.now();
		let frame = requestAnimationFrame(function tick(now) {
			// Time in the background doesn't count.
			elapsed += Math.min(100, Math.max(0, now - last));
			last = now;
			progress = Math.min(1, elapsed / PICTURE_MS);
			if (progress >= 1) {
				next();
				// The last slide of someone can be followed by itself, if it stays open.
				elapsed = 0;
			}
			frame = requestAnimationFrame(tick);
		});
		return () => cancelAnimationFrame(frame);
	});

	$effect(() => {
		const el = video;
		if (!el || failed) return;
		if (!running) return el.pause();
		el.play().catch((err: unknown) => {
			// Browsers may only allow it without sound.
			if (err instanceof DOMException && err.name === 'NotAllowedError' && !el.muted) {
				muted = true;
				el.muted = true;
				void el.play().catch(() => (paused = true));
			}
		});
	});
	function onTime() {
		if (video?.duration) progress = Math.min(1, video.currentTime / video.duration);
	}

	// ── Fingers ──

	function release() {
		clearTimeout(holding);
		start = null;
		held = false;
		pressed = false;
		drag = null;
	}
	$effect(() => () => clearTimeout(holding));

	function onDown(e: PointerEvent) {
		if (!e.isPrimary || e.button !== 0) return;
		start = { id: e.pointerId, x: e.clientX, y: e.clientY };
		spent = false;
		pressed = true;
		holding = setTimeout(() => {
			held = true;
			spent = true;
		}, HOLD_MS);
	}
	function onMove(e: PointerEvent) {
		if (!start || e.pointerId !== start.id) return;
		const dx = e.clientX - start.x;
		const dy = e.clientY - start.y;
		if (!drag) {
			if (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE_FROM) return;
			spent = true;
			clearTimeout(holding);
			(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
			drag = { x: 0, y: 0 };
		}
		// One way or the other, as it began.
		const across = drag.x || drag.y ? drag.x !== 0 : Math.abs(dx) > Math.abs(dy);
		drag = across ? { x: dx || 1, y: 0 } : { x: 0, y: dy || 1 };
	}
	function onUp(e: PointerEvent) {
		if (!start || e.pointerId !== start.id) return;
		const moved = drag;
		release();
		if (!moved) return;
		if (moved.y > SWIPE_DOWN) onClose();
		else if (moved.x < -SWIPE_ACROSS) after >= 0 ? goTo(after) : onClose();
		else if (moved.x > SWIPE_ACROSS && before >= 0) goTo(before);
	}
	function onTap(go: () => void) {
		if (!spent) go();
		spent = false;
	}

	const shift = $derived.by(() => {
		if (!drag) return '';
		if (drag.y > 0) return `translateY(${drag.y}px) scale(${Math.max(0.8, 1 - drag.y / 1500)})`;
		// Less, where there is nobody to go to.
		return `translateX(${drag.x * (drag.x > 0 && before < 0 ? 0.15 : 0.6)}px)`;
	});

	function onKey(e: KeyboardEvent) {
		if (!open) return;
		if (e.key === 'ArrowLeft') previous();
		else if (e.key === 'ArrowRight') next();
		else if (e.key === ' ' && !(e.target instanceof HTMLButtonElement)) {
			e.preventDefault();
			paused = !paused;
		}
	}

	function ago(iso: string): string {
		const mins = Math.floor(Math.max(0, Date.now() - Date.parse(iso)) / 60_000);
		if (mins < 1) return 'just now';
		return mins < 60 ? `${mins}m` : `${Math.floor(mins / 60)}h`;
	}

	let content = $state<HTMLElement | null>(null);
	const BUTTON =
		'flex size-11 items-center justify-center rounded-full text-white outline-none hover:bg-white/15 focus-visible:ring-2 focus-visible:ring-white';
	const ARROW = `${BUTTON} z-10 hidden shrink-0 bg-white/10 roomy:flex`;
</script>

<!-- A mouse can let go next to the card. -->
<svelte:window onkeydown={onKey} onpointerup={onUp} />

{#snippet beside(person: number, go: string)}
	{#if person >= 0}
		{@const other = people[person]}
		{@const theirs = resolveProfile(other.did, other.instanceUrl)}
		{@const title = displayName(theirs, other.did)}
		{@const cover = resolveStories(other.did, other.instanceUrl).slides[0]}
		<button
			type="button"
			onclick={() => goTo(person)}
			aria-label="{go}: {title}"
			class="relative hidden aspect-[9/16] h-[min(40dvh,22rem)] shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-neutral-800 opacity-60 transition-opacity outline-none hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-white lg:roomy:flex"
		>
			{#if cover?.mime_type.startsWith('image/')}
				<img
					src={storyMedia(cover)}
					alt=""
					class="absolute inset-0 size-full scale-110 object-cover opacity-60 blur-md"
				/>
			{/if}
			<span class="relative flex w-full flex-col items-center gap-2 px-3">
				<Avatar.Root class="size-14 border-2 border-white/80">
					{#if theirs.avatar_url}
						<Avatar.Image src={proxied(theirs.avatar_url)} alt="" />
					{/if}
					<Avatar.Fallback class="text-sm text-foreground">
						{title.slice(0, 2).toUpperCase()}
					</Avatar.Fallback>
				</Avatar.Root>
				<span class="w-full truncate text-center text-sm font-medium text-white drop-shadow">
					{title}
				</span>
			</span>
		</button>
	{/if}
{/snippet}

<Dialog.Root
	{open}
	onOpenChange={(v) => {
		if (!v) onClose();
	}}
>
	<Dialog.Content
		bind:ref={content}
		showCloseButton={false}
		onOpenAutoFocus={(e) => {
			e.preventDefault();
			content?.focus();
		}}
		class="inset-0 top-0 left-0 flex h-dvh w-full max-w-none translate-x-0 translate-y-0 items-center justify-center gap-4 overflow-hidden rounded-none border-0 bg-black p-0 text-white shadow-none outline-none sm:max-w-none roomy:bg-black/90"
	>
		<Dialog.Title class="sr-only">
			{name}'s story{slides.length > 1 ? `, ${index + 1} of ${slides.length}` : ''}
		</Dialog.Title>
		<!-- Next to the card. Escape and the button do the same for the keyboard. -->
		<button
			type="button"
			tabindex="-1"
			aria-hidden="true"
			class="absolute inset-0 cursor-default"
			onclick={onClose}
		></button>

		<div class="hidden flex-1 justify-end lg:roomy:flex">
			{@render beside(before, 'Previous person')}
		</div>
		<button
			type="button"
			class="{ARROW} {index > 0 || before >= 0 ? '' : 'invisible'}"
			onclick={previous}
			aria-label="Previous story"
		>
			<ChevronLeft class="size-6" />
		</button>

		<div
			class="relative size-full overflow-hidden bg-neutral-950 select-none [-webkit-touch-callout:none] roomy:aspect-[9/16] roomy:h-[min(90dvh,56rem)] roomy:w-auto roomy:shrink-0 roomy:rounded-2xl {drag
				? 'rounded-2xl'
				: 'transition-transform duration-200 motion-reduce:transition-none'}"
			style:transform={shift}
		>
			{#if slide && media}
				{#key media.id}
					{#if isVideo}
						<video
							bind:this={video}
							src={media.src}
							bind:muted
							onerror={renewMedia}
							oncanplay={() => (ready = true)}
							onplaying={() => (ready = true)}
							onwaiting={() => (ready = false)}
							ontimeupdate={onTime}
							onended={next}
							class="absolute inset-0 size-full object-contain"
							autoplay
							playsinline
						>
							<track kind="captions" label="Captions unavailable" />
						</video>
					{:else}
						<!-- Fills what a picture of another shape leaves free, so nothing is cut off. -->
						<img
							src={media.src}
							alt=""
							aria-hidden="true"
							class="absolute inset-0 size-full scale-125 object-cover opacity-50 blur-2xl"
						/>
						<img
							src={media.src}
							onload={() => (ready = true)}
							onerror={renewMedia}
							alt="Story by {name}"
							class="absolute inset-0 size-full object-contain {failed ? 'invisible' : ''}"
							draggable="false"
						/>
					{/if}
				{/key}
			{/if}
			{#if failed}
				<p
					class="absolute inset-0 flex items-center justify-center px-8 text-center text-sm text-white/80"
				>
					This story couldn't be loaded.
				</p>
			{:else if !ready}
				<div
					class="absolute inset-0 flex items-center justify-center"
					role="status"
					aria-label="Loading"
				>
					<LoaderCircle class="size-8 animate-spin text-white/70" />
				</div>
			{/if}

			<!-- Left third goes back, the rest goes on. Holding pauses, swiping changes the person or closes. -->
			<div
				class="absolute inset-0 flex touch-none"
				role="presentation"
				onpointerdown={onDown}
				onpointermove={onMove}
				onpointercancel={release}
				onmousedown={(e) => e.preventDefault()}
				oncontextmenu={(e) => e.preventDefault()}
			>
				<button
					type="button"
					class="w-1/3 cursor-default outline-none focus-visible:bg-white/5"
					onclick={() => onTap(previous)}
					aria-label="Previous"
				></button>
				<button
					type="button"
					class="w-2/3 cursor-default outline-none focus-visible:bg-white/5"
					onclick={() => onTap(next)}
					aria-label="Next"
				></button>
			</div>

			<div
				class="pointer-events-none absolute inset-x-0 top-0 bg-gradient-to-b from-black/70 to-transparent px-3 pt-[max(env(safe-area-inset-top),0.75rem)] pb-10 transition-opacity duration-200 {held ||
				drag
					? 'opacity-0'
					: ''}"
			>
				<div class="flex gap-1" aria-hidden="true">
					{#each slides as s, i (s.id)}
						<div class="h-[3px] flex-1 overflow-hidden rounded-full bg-white/30">
							<div
								class="h-full origin-left bg-white"
								style:transform="scaleX({i < index ? 1 : i === index ? progress : 0})"
							></div>
						</div>
					{/each}
				</div>
				<div class="mt-2 flex items-center gap-2.5">
					<Avatar.Root class="size-9">
						{#if profile.avatar_url}
							<Avatar.Image src={proxied(profile.avatar_url)} alt="" />
						{/if}
						<Avatar.Fallback class="text-xs text-foreground">
							{name.slice(0, 2).toUpperCase()}
						</Avatar.Fallback>
					</Avatar.Root>
					<div class="min-w-0 flex-1 leading-tight">
						<p class="flex items-baseline gap-1.5 text-sm">
							<span class="truncate font-semibold">{name}</span>
							{#if slide}
								<span class="shrink-0 text-xs text-white/70">{ago(slide.published_at)}</span>
							{/if}
						</p>
						{#if slide?.audience === 'close_friends'}
							<p class="flex items-center gap-1 text-xs font-medium text-green-400">
								<Star class="size-3 fill-current" /> Close friends
							</p>
						{:else if slide?.audience}
							<p class="flex items-center gap-1 text-xs text-white/80">
								{#if slide.audience === 'public'}<Globe class="size-3" />{:else}<Users
										class="size-3"
									/>{/if}
								{audienceLabel(slide.audience)}
							</p>
						{:else}
							<p class="truncate text-xs text-white/70">{handle}</p>
						{/if}
					</div>
					<div class="flex {held || drag ? '' : 'pointer-events-auto'}">
						{#if isVideo}
							<button
								type="button"
								class={BUTTON}
								onclick={() => (muted = !muted)}
								aria-label={muted ? 'Turn sound on' : 'Turn sound off'}
							>
								{#if muted}<VolumeX class="size-5" />{:else}<Volume2 class="size-5" />{/if}
							</button>
						{/if}
						<button
							type="button"
							class={BUTTON}
							onclick={() => (paused = !paused)}
							aria-label={paused ? 'Go on' : 'Pause'}
						>
							{#if paused}<Play class="size-5" />{:else}<Pause class="size-5" />{/if}
						</button>
						<button type="button" class={BUTTON} onclick={onClose} aria-label="Close">
							<X class="size-6" />
						</button>
					</div>
				</div>
			</div>
		</div>

		<button
			type="button"
			class="{ARROW} {index < slides.length - 1 || after >= 0 ? '' : 'invisible'}"
			onclick={next}
			aria-label="Next story"
		>
			<ChevronRight class="size-6" />
		</button>
		<div class="hidden flex-1 lg:roomy:flex">
			{@render beside(after, 'Next person')}
		</div>
	</Dialog.Content>
</Dialog.Root>
