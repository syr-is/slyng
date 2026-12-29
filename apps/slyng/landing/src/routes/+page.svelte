<script lang="ts">
	import Sling from '$lib/sling.svelte';
	import { apps, checked, rows, sources } from '$lib/compare';

	const app = 'https://app.slyng.gg';
	const repo = 'https://github.com/syr-is/slyng';
	const title = 'Slyng: group chat where your account belongs to you';
	const description =
		'Group chat with voice, video and self-hosting, built on an open identity protocol. Change servers and keep the same ID, profile, posts and files.';
</script>

<svelte:head>
	<title>{title}</title>
	<meta name="description" content={description} />
	<link rel="canonical" href="https://slyng.gg/" />
	<meta property="og:type" content="website" />
	<meta property="og:url" content="https://slyng.gg/" />
	<meta property="og:title" content={title} />
	<meta property="og:description" content={description} />
	<meta property="og:image" content="https://slyng.gg/og.png" />
	<meta name="twitter:card" content="summary_large_image" />
</svelte:head>

<div class="hero">
	<header>
		<a class="wordmark" href="/" aria-label="Slyng home">Slyng</a>
		<nav aria-label="Main">
			<a href="#protocol">Protocol</a>
			<a href="#self-host">Self-host</a>
			<a href="#compare">Compare</a>
			<a href={repo}>GitHub</a>
		</nav>
		<a class="button small" href={app}>Open Slyng</a>
	</header>

	<main class="intro" id="top">
		<div class="pitch">
			<h1>Change servers. Stay you.</h1>
			<p>
				Slyng is group chat with channels, voice and video, built on an open identity protocol. Your
				account is a key, not a row in someone's database, so you can move it to any Slyng server,
				including your own.
			</p>
			<div class="actions">
				<a class="button" href={app}>Open Slyng</a>
				<a class="button quiet" href="#self-host">Host it yourself</a>
			</div>
		</div>
		<Sling />
	</main>
</div>

<section class="product" aria-label="The app">
	<img
		class="desktop"
		src="/app.webp"
		srcset="/app-1240.webp 1240w, /app.webp 2480w"
		sizes="(max-width: 1300px) 92vw, 1200px"
		width="2480"
		height="1400"
		alt="Slyng on a desktop: the Tuesday Repair Club server with its channels on the left, a conversation about a sewing machine manual in the middle, and members grouped by role on the right"
	/>
</section>

<section class="chat">
	<div class="copy">
		<h2>The chat part works how you'd hope</h2>
		<p>
			Make a server, sort it into channels and categories, and drop into a voice room when typing
			gets slow. There's nothing new to learn before your friends can use it.
		</p>
		<dl>
			<div>
				<dt>Talk</dt>
				<dd>
					Voice rooms, video and screen sharing. Direct messages, replies, mentions and search.
				</dd>
			</div>
			<div>
				<dt>Run a community</dt>
				<dd>
					Roles with permissions per channel and per category, invites limited to one person or one
					server, bans with history, and an audit log. Deleted messages go to a trash you can
					restore from.
				</dd>
			</div>
			<div>
				<dt>Have a life outside the channel</dt>
				<dd>
					A profile, posts, stories, and your own emoji and GIFs. They belong to you, so they show
					up wherever you do.
				</dd>
			</div>
		</dl>
	</div>
	<img
		class="phone"
		src="/phone.webp"
		width="780"
		height="1560"
		loading="lazy"
		alt="The same conversation in Slyng on a phone, with tabs for home, direct messages, friends and your profile"
	/>
</section>

<section class="ownership">
	<h2>What comes with you when you leave</h2>
	<div class="split">
		<div class="goes">
			<h3>Yours, in one download</h3>
			<ul>
				<li>Your ID</li>
				<li>Profile</li>
				<li>Posts</li>
				<li>Stories</li>
				<li>Files</li>
				<li>Emoji and GIFs</li>
				<li>Comments</li>
				<li>Follows</li>
			</ul>
		</div>
		<div class="stays">
			<h3>Stays with the community</h3>
			<p>
				Channel messages and direct messages live on the server they were sent on, because they're a
				shared conversation and not only yours. Whoever runs that server can read them.
			</p>
		</div>
	</div>
	<p class="how">
		Export from settings, then sign up on another server with the file. On a password account the
		export is signed with your key, and the new server checks that signature and every file before
		letting you in.
	</p>
</section>

<section class="protocol" id="protocol">
	<div class="lead">
		<h2>An ID with no landlord</h2>
		<p>
			Slyng runs on syr, an open protocol for identity. Most federated networks give you an address
			like <span class="nowrap">name@server</span>, so your name is stuck to the server. A syr ID is
			made from your public key and never mentions a server at all.
		</p>
	</div>

	<div class="did" role="img" aria-label="A syr ID: did:syr followed by a public key">
		<span class="method">did:syr:</span><span class="key"
			>z6Mkv99icG5qE8cia1HBgK6eUkmpCbgFkybazTp5rayhg5AY</span
		>
	</div>

	<ol>
		<li>
			<h3>Servers look you up</h3>
			<p>
				Every server publishes a small public file saying where to find someone's profile, posts and
				stories. Other servers read it. <a href="{app}/.well-known/syr">Here's ours.</a>
			</p>
		</li>
		<li>
			<h3>They don't keep a copy of you</h3>
			<p>
				Your name and picture are fetched from your own server when they're needed. Change them once
				and they change everywhere.
			</p>
		</li>
		<li>
			<h3>They don't see who's looking</h3>
			<p>
				Pictures and profiles from other servers load through yours, so a stranger's server never
				gets your IP address just because you scrolled past.
			</p>
		</li>
		<li>
			<h3>You can change the lock</h3>
			<p>
				Replace a key you no longer trust and your ID stays the same. Let your server hold the key,
				encrypted with your password, or keep it on your own device.
			</p>
		</li>
	</ol>
</section>

<section class="host" id="self-host">
	<div>
		<h2>Your server, your rules, one file</h2>
		<p>
			Slyng ships as ready-made images for Intel, AMD and ARM machines, so there's nothing to
			compile. A single Compose file starts the app, the database and the voice server. Uploads go
			to Cloudflare R2 or to storage you run yourself.
		</p>
		<p>
			Keep sign-ups open, make them invite-only, or close them. People on other servers can still
			sign in with the ID they already have.
		</p>
		<a class="button" href="{repo}/blob/main/DEPLOYMENT.md">Read the deployment guide</a>
	</div>
	<pre aria-label="Commands to start a Slyng server"><code
			><span class="comment"># get the Compose file</span>
git clone https://github.com/syr-is/slyng
cd slyng

<span class="comment"># add your domain, secrets and storage</span>
cp .env.example .env

<span class="comment"># start it behind your reverse proxy</span>
docker compose -f docker-compose.prod.yml up -d</code
		></pre>
</section>

<section class="compare" id="compare">
	<h2>How it compares, including where we're behind</h2>
	<p>
		Slyng is young. If you need encrypted calls, bots or phone apps today, one of these will suit
		you better. If you want an account you can pack up and take with you, start here.
	</p>
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<div class="table" tabindex="0" role="region" aria-label="Feature comparison">
		<table>
			<thead>
				<tr>
					<td></td>
					{#each apps as name (name)}
						<th scope="col">{name}</th>
					{/each}
				</tr>
			</thead>
			<tbody>
				{#each rows as row (row.label)}
					<tr>
						<th scope="row">{row.label}</th>
						{#each row.answers as answer, i (i)}
							<td class={answer.mark} data-app={apps[i]}>{answer.text}</td>
						{/each}
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
	<p class="note">
		Checked {checked} against each project's own pages:
		{#each sources as source, i (source.name)}
			<a href={source.url}>{source.name}</a>{i < sources.length - 1 ? ', ' : '.'}
		{/each}
		"Not stated" means we couldn't find an answer there. See something wrong?
		<a href="{repo}/issues">Tell us.</a>
	</p>
</section>

<footer>
	<h2>Bring your people.</h2>
	<div class="actions">
		<a class="button" href={app}>Open Slyng</a>
		<a class="button quiet" href="{repo}/issues">See what's being built</a>
	</div>
	<nav aria-label="Footer">
		<a href={repo}>Source code</a>
		<a href="{repo}/blob/main/DEPLOYMENT.md">Self-hosting</a>
		<a href="https://github.com/syr-is/syr">The syr protocol</a>
	</nav>
</footer>

<style>
	/* ── Shared ─────────────────────────────────────────────── */
	section,
	footer {
		padding: clamp(4.5rem, 10vw, 9rem) var(--gutter);
	}

	.button {
		display: inline-block;
		padding: 0.85rem 1.4rem;
		border: 2px solid var(--ink);
		border-radius: 10px;
		background: var(--ink);
		color: var(--paper);
		font-weight: 650;
		line-height: 1.2;
		text-decoration: none;
		transition:
			background 0.2s var(--ease),
			color 0.2s var(--ease);
	}

	.button:hover {
		background: var(--strap-deep);
		border-color: var(--strap-deep);
		color: var(--paper);
	}

	.button.quiet {
		background: transparent;
		color: var(--ink);
	}

	.button.quiet:hover {
		background: var(--ink);
		border-color: var(--ink);
		color: var(--paper);
	}

	.button.small {
		padding: 0.6rem 1rem;
		font-size: 1rem;
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.75rem;
	}

	.nowrap {
		white-space: nowrap;
	}

	h3 {
		font-size: 1.2em;
		font-weight: 700;
		line-height: 1.25;
	}

	/* ── Hero ───────────────────────────────────────────────── */
	.hero {
		padding-bottom: clamp(9rem, 22vw, 19rem);
		background: var(--webbing);
	}

	header {
		display: flex;
		align-items: center;
		gap: 1.5rem;
		padding: 1.25rem var(--gutter);
	}

	.wordmark {
		margin-right: auto;
		font-family: var(--display);
		font-size: 1.7rem;
		font-stretch: 130%;
		font-weight: 900;
		letter-spacing: -0.04em;
		line-height: 1;
		text-decoration: none;
	}

	header nav {
		display: flex;
		gap: 1.5rem;
		font-size: 1rem;
		font-weight: 600;
	}

	header nav a,
	footer nav a {
		text-decoration: none;
	}

	header nav a:hover,
	footer nav a:hover {
		text-decoration: underline;
	}

	.intro {
		display: grid;
		grid-template-columns: minmax(0, 1.05fr) minmax(0, 0.95fr);
		align-items: center;
		gap: clamp(2.5rem, 6vw, 6rem);
		padding: clamp(2rem, 5vw, 4.5rem) var(--gutter) 0;
	}

	h1 {
		font-size: clamp(3rem, 0.6rem + 6.3vw, 7.2rem);
		font-stretch: 122%;
		font-weight: 900;
		line-height: 0.9;
		letter-spacing: -0.04em;
	}

	.pitch p {
		max-width: 34em;
		margin: clamp(1.25rem, 2.5vw, 2rem) 0;
		font-size: 1.12em;
	}

	/* ── Product ────────────────────────────────────────────── */
	.product {
		margin-top: calc(clamp(6rem, 17vw, 15rem) * -1);
		padding-block: 0;
	}

	.desktop {
		display: block;
		width: min(100%, 75rem);
		height: auto;
		margin-inline: auto;
		border-radius: clamp(10px, 1.4vw, 18px);
		box-shadow: 0 30px 60px -30px oklch(0.255 0.045 165 / 0.55);
	}

	/* ── Chat ───────────────────────────────────────────────── */
	.chat {
		display: grid;
		grid-template-columns: minmax(0, 1.25fr) minmax(0, 0.75fr);
		align-items: center;
		gap: clamp(2.5rem, 8vw, 8rem);
		max-width: 88rem;
		margin-inline: auto;
	}

	.copy > p {
		max-width: 36em;
		margin-top: 1.5rem;
	}

	.copy dl {
		display: grid;
		gap: 1.75rem;
		margin-top: clamp(2rem, 4vw, 3.25rem);
	}

	.copy dt {
		font-size: 1.2em;
		font-weight: 700;
	}

	.copy dd {
		max-width: 38em;
		color: var(--ink-soft);
	}

	.phone {
		justify-self: center;
		width: min(100%, 21rem);
		height: auto;
		border: 8px solid var(--ink);
		border-radius: 38px;
	}

	/* ── Ownership ──────────────────────────────────────────── */
	.ownership {
		background: var(--strap-deep);
		color: var(--paper);
	}

	.ownership h2 {
		max-width: 13em;
	}

	.split {
		display: grid;
		grid-template-columns: minmax(0, 1.7fr) minmax(0, 1fr);
		gap: clamp(2rem, 6vw, 6rem);
		margin-top: clamp(2.5rem, 5vw, 4.5rem);
	}

	.goes ul {
		display: flex;
		flex-wrap: wrap;
		gap: 0.6rem;
		margin-top: 1.1rem;
	}

	.goes li {
		padding: 0.35em 0.7em 0.4em;
		border-radius: 8px;
		background: var(--webbing);
		color: var(--ink);
		font-family: var(--display);
		font-size: clamp(1.25rem, 0.9rem + 1.5vw, 2.1rem);
		font-weight: 750;
		line-height: 1.1;
		letter-spacing: -0.02em;
	}

	.stays p {
		margin-top: 1.1rem;
	}

	.ownership p {
		font-weight: 550;
	}

	.how {
		max-width: 44em;
		margin-top: clamp(2.5rem, 5vw, 4rem);
		padding-top: 1.5rem;
		border-top: 2px dashed oklch(0.978 0.012 95 / 0.75);
	}

	/* ── Protocol ───────────────────────────────────────────── */
	.protocol {
		background: var(--forest);
		color: var(--paper);
		line-height: 1.62;
	}

	.lead {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		align-items: end;
		gap: 1.5rem clamp(2rem, 6vw, 6rem);
	}

	.did {
		margin-block: clamp(3rem, 7vw, 6rem);
		font-family: var(--mono);
		font-size: clamp(1.4rem, 0.7rem + 3.1vw, 3.6rem);
		font-weight: 600;
		line-height: 1.2;
		letter-spacing: -0.03em;
		overflow-wrap: anywhere;
	}

	.method {
		color: var(--mint);
	}

	.key {
		color: var(--webbing);
	}

	.protocol ol {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: clamp(2rem, 4vw, 3.5rem) clamp(2rem, 6vw, 6rem);
	}

	.protocol li p {
		max-width: 34em;
		margin-top: 0.4rem;
		color: oklch(0.9 0.02 150);
	}

	/* ── Self-host ──────────────────────────────────────────── */
	.host {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		align-items: center;
		gap: clamp(2.5rem, 6vw, 6rem);
	}

	.host p {
		max-width: 36em;
		margin-top: 1.4rem;
	}

	.host .button {
		margin-top: 2rem;
	}

	pre {
		overflow-x: auto;
		margin: 0;
		padding: clamp(1.25rem, 3vw, 2.25rem);
		border-radius: 14px;
		background: var(--ink);
		color: var(--paper);
		font-family: var(--mono);
		font-size: clamp(0.82rem, 0.75rem + 0.25vw, 0.98rem);
		line-height: 1.75;
	}

	.comment {
		color: var(--mint);
	}

	/* ── Compare ────────────────────────────────────────────── */
	.compare {
		padding-top: 0;
	}

	.compare h2 {
		max-width: 14em;
	}

	.compare > p {
		max-width: 40em;
		margin-top: 1.5rem;
	}

	.table {
		overflow-x: auto;
		margin-top: clamp(2rem, 4vw, 3.5rem);
	}

	table {
		width: 100%;
		min-width: 44rem;
		border-collapse: collapse;
		font-size: 1rem;
		line-height: 1.35;
		text-align: left;
	}

	th,
	td {
		padding: 0.95rem 1rem;
		border-bottom: 1px solid var(--paper-line);
		vertical-align: top;
	}

	thead th {
		font-family: var(--display);
		font-size: 1.25rem;
		font-weight: 800;
	}

	tbody th {
		width: 26%;
		padding-left: 0;
		font-weight: 600;
	}

	thead th:nth-child(2),
	tbody td:nth-child(2) {
		background: var(--webbing);
		border-bottom-color: var(--webbing-deep);
	}

	thead th:nth-child(2) {
		border-radius: 12px 12px 0 0;
	}

	tbody tr:last-child td:nth-child(2) {
		border-radius: 0 0 12px 12px;
	}

	td.yes {
		font-weight: 700;
	}

	td.no,
	td.soon,
	td.unknown {
		color: var(--ink-soft);
	}

	.compare > .note {
		max-width: 48em;
		font-size: 0.95rem;
	}

	/* ── Footer ─────────────────────────────────────────────── */
	footer {
		background: var(--webbing);
	}

	footer h2 {
		font-size: clamp(3rem, 1rem + 8.5vw, 9rem);
		font-stretch: 122%;
		font-weight: 900;
		line-height: 0.9;
		letter-spacing: -0.04em;
	}

	footer .actions {
		margin-top: clamp(1.75rem, 4vw, 3rem);
	}

	footer nav {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem 1.75rem;
		margin-top: clamp(3.5rem, 8vw, 7rem);
		font-size: 1rem;
		font-weight: 600;
	}

	/* ── Smaller screens ────────────────────────────────────── */
	@media (max-width: 900px) {
		.intro,
		.chat,
		.split,
		.lead,
		.host {
			grid-template-columns: minmax(0, 1fr);
		}

		h1 {
			font-size: clamp(3rem, 14.5vw, 7rem);
		}
	}

	@media (max-width: 640px) {
		header nav {
			display: none;
		}

		.protocol ol {
			grid-template-columns: minmax(0, 1fr);
		}

		/* A four-column table doesn't fit a phone, so each row becomes a list. */
		.table {
			overflow: visible;
		}

		table,
		tbody,
		tr {
			display: block;
			min-width: 0;
		}

		thead {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip-path: inset(50%);
		}

		tbody th {
			display: block;
			width: auto;
			padding: 1.75rem 0 0.6rem;
			border: 0;
			font-size: 1.15rem;
			font-weight: 700;
		}

		td {
			display: grid;
			grid-template-columns: 5.5rem 1fr;
			gap: 0.75rem;
			padding: 0.6rem 0.75rem;
		}

		td::before {
			content: attr(data-app);
			color: var(--ink);
			font-weight: 600;
		}

		tbody td:nth-child(2),
		tbody tr:last-child td:nth-child(2) {
			border-radius: 8px;
		}
	}
</style>
