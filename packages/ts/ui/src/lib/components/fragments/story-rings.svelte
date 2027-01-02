<script lang="ts">
	import { onMount } from 'svelte';
	import { Plus } from '@lucide/svelte';
	import * as Avatar from '@slyng/ui/avatar';
	import * as Dialog from '@slyng/ui/dialog';
	import { getAuth } from '@slyng/app-core/stores/auth.svelte';
	import { getFollows } from '@slyng/app-core/stores/follows.svelte';
	import { displayName, resolveProfile } from '@slyng/app-core/stores/profiles.svelte';
	import { getRelations } from '@slyng/app-core/stores/relations.svelte';
	import {
		hasCloseFriendStory,
		hasStories,
		invalidateStories,
		latestStoryAt,
		loadStoryRings,
		resolveStories
	} from '@slyng/app-core/stores/stories.svelte';
	import { isLocalIdentity } from '@slyng/app-core/upload/idp-upload';
	import { proxied } from '@slyng/app-core/utils/proxy';
	import StoryComposer from './settings/story-composer.svelte';
	import StoryRing from './story-ring.svelte';
	import StoryViewer from './story-viewer.svelte';

	/** You first, then friends and people you follow who have a story, the latest first. */
	const auth = getAuth();
	const relations = getRelations();
	const follows = getFollows();

	const me = $derived(auth.identity?.did);
	const home = $derived(auth.identity?.syr_instance_url);
	const profile = $derived(me ? resolveProfile(me, home) : null);
	const name = $derived(me && profile ? displayName(profile, me) : '');
	const mine = $derived(!!me && hasStories(me));
	const mineClose = $derived(!!me && hasCloseFriendStory(me));

	// Stories are kept where the account is.
	let canAdd = $state(false);
	$effect(() => {
		void isLocalIdentity(home).then((local) => (canAdd = local));
	});

	const instanceOf = (did: string) =>
		relations.instanceFor(did) ?? follows.following.get(did) ?? undefined;
	const people = $derived(
		[...new Set([...relations.friends, ...follows.following.keys()])].filter(
			(did) => did !== me && !relations.isCutOff(did) && !relations.isIgnored(did)
		)
	);

	onMount(() => void loadStoryRings());
	// Those on other sites are asked there. This one has told already.
	$effect(() => {
		void askOthers(people.map((did) => ({ did, url: instanceOf(did) })));
	});
	async function askOthers(all: { did: string; url?: string }[]) {
		for (const { did, url } of all) {
			if (url && !(await isLocalIdentity(url))) resolveStories(did, url);
		}
	}
	const withStories = $derived(
		people.filter(hasStories).sort((a, b) => latestStoryAt(b) - latestStoryAt(a))
	);

	let viewing = $state<string | null>(null);
	/** Yours are on their own. The others go on to whoever is next in the row. */
	const queue = $derived(
		viewing === me
			? undefined
			: withStories.map((did) => ({ did, instanceUrl: instanceOf(did) }))
	);
	let adding = $state(false);
</script>

{#if me && (canAdd || mine || withStories.length)}
	<section aria-label="Stories" class="flex gap-3 overflow-x-auto pb-2">
		{#if canAdd || mine}
			<div class="relative flex w-[4.5rem] shrink-0 flex-col items-center gap-1">
				<button
					type="button"
					onclick={() => (mine ? (viewing = me) : (adding = true))}
					class="rounded-full p-[3px] outline-none focus-visible:ring-2 focus-visible:ring-ring {mineClose
						? 'bg-green-500'
						: mine
							? 'bg-gradient-to-tr from-pink-500 via-orange-400 to-yellow-400'
							: 'bg-border'}"
					aria-label={mine ? 'Your story' : 'Add a story'}
				>
					<Avatar.Root class="h-14 w-14 border-2 border-background">
						{#if profile?.avatar_url}
							<Avatar.Image src={proxied(profile.avatar_url)} alt="" />
						{/if}
						<Avatar.Fallback class="text-sm">{name.slice(0, 2).toUpperCase()}</Avatar.Fallback>
					</Avatar.Root>
				</button>
				{#if canAdd}
					<button
						type="button"
						onclick={() => (adding = true)}
						class="absolute top-10 right-0 flex size-6 items-center justify-center rounded-full border-2 border-background bg-primary text-primary-foreground"
						aria-label="Add or remove stories"
					>
						<Plus class="size-3.5" />
					</button>
				{/if}
				<span class="w-full truncate text-center text-[11px] text-muted-foreground">
					{mine ? 'Your story' : 'Add a story'}
				</span>
			</div>
		{/if}
		{#each withStories as did (did)}
			<StoryRing {did} instanceUrl={instanceOf(did)} onOpen={() => (viewing = did)} />
		{/each}
	</section>
{/if}

{#if viewing}
	<StoryViewer
		open={true}
		did={viewing}
		instanceUrl={viewing === me ? home : instanceOf(viewing)}
		{queue}
		onClose={() => (viewing = null)}
	/>
{/if}

<Dialog.Root bind:open={adding}>
	<Dialog.Content class="max-h-[90dvh] max-w-lg overflow-y-auto">
		<Dialog.Header>
			<Dialog.Title>Your stories</Dialog.Title>
			<Dialog.Description>Stories disappear after 24 hours.</Dialog.Description>
		</Dialog.Header>
		<StoryComposer onChanged={() => me && invalidateStories(me)} />
	</Dialog.Content>
</Dialog.Root>
