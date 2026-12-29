<script lang="ts">
	/**
	 * A strap hung between two servers with one person clipped to it. Moving
	 * them slides the clip along the strap: the length of a taut strap is fixed,
	 * so the clip travels on an ellipse whose foci are the two anchors.
	 */
	const W = 640;
	const LEFT = { x: 70, y: 62 };
	const RIGHT = { x: 570, y: 62 };
	const LENGTH = 610;
	const START = 0.27;
	const END = 0.73;

	const a = LENGTH / 2;
	const c = (RIGHT.x - LEFT.x) / 2;
	const b = Math.sqrt(a * a - c * c);
	const cx = (LEFT.x + RIGHT.x) / 2;

	const hosts = ['app.slyng.gg', 'chat.lindqvist.house'];

	let at = $state(0);
	let t = $state(START);
	let moving = $state(false);
	let frame = 0;

	const clip = $derived.by(() => {
		const x = LEFT.x + t * (RIGHT.x - LEFT.x);
		const y = LEFT.y + b * Math.sqrt(1 - ((x - cx) / a) ** 2);
		return { x, y };
	});
	const path = $derived(`M${LEFT.x} ${LEFT.y} L${clip.x} ${clip.y} L${RIGHT.x} ${RIGHT.y}`);

	function move() {
		const next = at === 0 ? 1 : 0;
		const from = t;
		const to = next ? END : START;
		at = next;
		cancelAnimationFrame(frame);
		if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
			t = to;
			return;
		}
		moving = true;
		const began = performance.now();
		const step = (now: number) => {
			const p = Math.min(1, (now - began) / 1100);
			t = from + (to - from) * (1 - (1 - p) ** 4);
			if (p < 1) frame = requestAnimationFrame(step);
			else moving = false;
		};
		frame = requestAnimationFrame(step);
	}

	$effect(() => () => cancelAnimationFrame(frame));
</script>

<figure class="sling" aria-labelledby="sling-caption">
	<div class="stage">
		<svg viewBox="0 0 {W} 460" aria-hidden="true">
			<path d={path} class="shadow" />
			<path d={path} class="strap" />
			<path d={path} class="stitch" />
			{#each [LEFT, RIGHT] as anchor, i (i)}
				<circle cx={anchor.x} cy={anchor.y} r="22" class="bolt" class:on={at === i} />
				<circle cx={anchor.x} cy={anchor.y} r="7" class="hole" />
			{/each}
			<circle cx={clip.x} cy={clip.y + 14} r="19" class="ring" />
		</svg>

		{#each hosts as host, i (host)}
			<p class="host" class:right={i === 1} class:on={at === i}>{host}</p>
		{/each}

		<div class="card" style:left="{(clip.x / W) * 100}%" style:top="{((clip.y + 28) / 460) * 100}%">
			<p class="name">Teo Lindqvist</p>
			<dl>
				<div>
					<dt>ID</dt>
					<dd class="mono">did:syr:z6Mkv99icG…hg5AY</dd>
				</div>
				<div>
					<dt>Server</dt>
					<dd class="mono" class:moving aria-live="polite">{hosts[at]}</dd>
				</div>
			</dl>
		</div>
	</div>

	<figcaption id="sling-caption">
		<button type="button" onclick={move}>
			{at === 0 ? 'Move Teo to their own server' : 'Move Teo back'}
		</button>
		<span>The server changes. The ID doesn't.</span>
	</figcaption>
</figure>

<style>
	.sling {
		container-type: inline-size;
		width: 100%;
	}

	.stage {
		position: relative;
		aspect-ratio: 640 / 460;
	}

	svg {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		overflow: visible;
	}

	path {
		fill: none;
		stroke-linejoin: round;
	}

	.shadow {
		stroke: var(--muted);
		stroke-width: 22;
		transform: translate(5px, 9px);
	}

	.strap {
		stroke: var(--foreground);
		stroke-width: 22;
	}

	.stitch {
		stroke: var(--background);
		stroke-width: 2.6;
		stroke-dasharray: 9 6;
	}

	.bolt {
		fill: var(--border);
		transition: fill 0.4s var(--ease);
	}

	.bolt.on {
		fill: var(--foreground);
	}

	.hole {
		fill: var(--background);
	}

	.ring {
		fill: none;
		stroke: var(--muted-foreground);
		stroke-width: 8;
	}

	.host {
		position: absolute;
		top: 0;
		left: 0;
		font-size: clamp(0.8rem, 2.9cqw, 1rem);
		font-weight: 600;
		line-height: 1.2;
		opacity: 0.72;
	}

	.host.right {
		left: auto;
		right: 0;
	}

	.host.on {
		opacity: 1;
		text-decoration: underline;
		text-decoration-color: var(--foreground);
		text-decoration-thickness: 0.18em;
		text-underline-offset: 0.3em;
	}

	.card {
		position: absolute;
		width: min(19rem, 58cqw);
		padding: clamp(0.8rem, 3cqw, 1.25rem);
		transform: translateX(-50%);
		border: 1px solid var(--border);
		border-radius: calc(var(--radius) + 4px);
		background: var(--card);
	}

	.name {
		font-size: clamp(1.05rem, 4.2cqw, 1.5rem);
		font-weight: 600;
		line-height: 1.1;
	}

	dl {
		display: grid;
		gap: 0.45rem;
		margin-top: 0.8rem;
	}

	dt {
		color: var(--muted-foreground);
		font-size: 0.78rem;
		line-height: 1.3;
	}

	.mono {
		font-family: var(--mono);
		font-size: clamp(0.68rem, 2.35cqw, 0.85rem);
		line-height: 1.35;
		white-space: nowrap;
	}

	.moving {
		color: var(--muted-foreground);
	}

	figcaption {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.6rem 1.1rem;
		margin-top: clamp(1rem, 14cqw - 1.5rem, 2.25rem);
		color: var(--muted-foreground);
		font-size: 0.9375rem;
	}

	button {
		height: 2.25rem;
		padding-inline: 0.875rem;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--background);
		color: var(--foreground);
		font: inherit;
		font-size: 0.875rem;
		font-weight: 500;
		cursor: pointer;
		transition: background 0.15s var(--ease);
	}

	button:hover {
		background: var(--muted);
	}
</style>
