<script lang="ts">
	import { computePosition, flip, offset, shift } from '@floating-ui/dom';
	import SuggestionList from '../posts/suggestion-list.svelte';
	import { postSuggestion } from './post-suggestion.svelte.js';

	const id = $props.id();
	let el = $state<HTMLDivElement | null>(null);

	$effect(() => {
		const { rect, items } = postSuggestion;
		if (!rect || !items.length || !el) return;
		const host = el;
		void computePosition({ getBoundingClientRect: () => rect }, host, {
			strategy: 'fixed',
			placement: 'bottom-start',
			middleware: [offset(8), flip(), shift({ padding: 8 })]
		}).then(({ x, y }) => {
			host.style.left = `${x}px`;
			host.style.top = `${y}px`;
		});
	});
</script>

{#if postSuggestion.items.length}
	<div bind:this={el} class="fixed z-50 w-72 max-w-[calc(100vw-1rem)]" style="left:0;top:0">
		<SuggestionList
			{id}
			items={postSuggestion.items}
			index={postSuggestion.index}
			onPick={(item) => postSuggestion.pick(item)}
			onPoint={(i) => (postSuggestion.index = i)}
		/>
	</div>
{/if}
