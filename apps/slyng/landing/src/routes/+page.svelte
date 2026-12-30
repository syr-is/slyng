<script lang="ts">
	import Sling from '$lib/sling.svelte';
	import { apps, checked, rows, sources } from '$lib/compare';

	const app = 'https://app.slyng.gg';
	const repo = 'https://github.com/syr-is/slyng';
	const latest = `${repo}/releases/latest`;
	const downloads = [
		{ system: 'macOS', files: [['Download for Mac', 'Slyng-macos.dmg']] },
		{ system: 'Windows', files: [['Download for Windows', 'Slyng-windows-x64.exe']] },
		{
			system: 'Linux',
			files: [
				['AppImage', 'Slyng-linux-x64.AppImage'],
				['deb', 'Slyng-linux-x64.deb'],
				['rpm', 'Slyng-linux-x64.rpm']
			]
		}
	];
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

<header>
	<div class="bar">
		<a class="wordmark" href="/" aria-label="Slyng home">Slyng</a>
		<nav aria-label="Main">
			<a href="#protocol">Protocol</a>
			<a href="#self-host">Self-host</a>
			<a href="#download">Download</a>
			<a href="#compare">Compare</a>
			<a href={repo}>GitHub</a>
		</nav>
		<a class="button small" href={app}>Open Slyng</a>
	</div>
</header>

<div class="hero">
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
					Voice rooms, video and screen sharing, encrypted so the server can't listen in. Direct and
					group messages, threads, polls, replies, mentions and search.
				</dd>
			</div>
			<div>
				<dt>Run a community</dt>
				<dd>
					Roles with permissions per channel and per category, invites limited to one person or one
					server, timeouts, slow mode, reports and an audit log. Bots and webhooks can do the
					repetitive parts.
				</dd>
			</div>
			<div>
				<dt>Have a life outside the channel</dt>
				<dd>
					A profile, posts, stories, and your own emoji and GIFs. They belong to you, so they show
					up wherever you do.
				</dd>
			</div>
			<div>
				<dt>Keep up, and keep your account</dt>
				<dd>
					Notifications for what you choose, even with the tab closed. Sign in with a passkey or a
					code from your phone as a second step, and keep a recovery code for a forgotten password.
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
				shared conversation and not only yours. Whoever runs that server can read them, except
				direct messages where you've turned on encryption.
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

<section class="download" id="download">
	<div>
		<h2>In the browser, or an app of its own</h2>
		<p>
			There's nothing to install to get started. The apps connect to any Slyng server you like, and
			on a desktop your push-to-talk key can work while you're in another window.
		</p>
		<p>
			The apps aren't signed yet, so macOS and Windows warn you the first time.
			<a href="{repo}#desktop-and-phone-apps">How to open them</a>
		</p>
	</div>
	<dl>
		{#each downloads as { system, files } (system)}
			<div>
				<dt>{system}</dt>
				<dd>
					{#each files as [label, file] (file)}
						<a href="{latest}/download/{file}">{label}</a>
					{/each}
				</dd>
			</div>
		{/each}
		<div>
			<dt>Android</dt>
			<dd>Use it in your browser for now</dd>
		</div>
		<div>
			<dt>iPhone</dt>
			<dd>Use it in Safari for now</dd>
		</div>
	</dl>
</section>

<section class="compare" id="compare">
	<h2>How it compares, including where we're behind</h2>
	<p>
		Slyng is young, and the others have more people, more bots and years more polish. If you want an
		account you can pack up and take with you, start here.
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
	footer,
	.bar,
	.intro {
		width: 100%;
		max-width: calc(var(--page) + var(--gutter) * 2);
		margin-inline: auto;
		padding-inline: var(--gutter);
	}

	section {
		padding-block: clamp(3.5rem, 8vw, 6.5rem);
	}

	.button {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		height: 2.5rem;
		padding-inline: 1.1rem;
		border: 1px solid transparent;
		border-radius: var(--radius);
		background: var(--primary);
		color: var(--primary-foreground);
		font-size: 0.9375rem;
		font-weight: 500;
		text-decoration: none;
		white-space: nowrap;
		transition:
			background 0.15s var(--ease),
			opacity 0.15s var(--ease);
	}

	.button:hover {
		opacity: 0.85;
	}

	.button.quiet {
		border-color: var(--border);
		background: var(--background);
		color: var(--foreground);
	}

	.button.quiet:hover {
		background: var(--muted);
		opacity: 1;
	}

	.button.small {
		height: 2rem;
		padding-inline: 0.75rem;
		font-size: 0.875rem;
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.625rem;
	}

	.nowrap {
		white-space: nowrap;
	}

	h3,
	dt {
		font-size: 1rem;
		font-weight: 600;
		line-height: 1.4;
	}

	.copy > p,
	.copy dd,
	.pitch p,
	.lead p,
	.stays p,
	.how,
	.host p,
	.compare > p,
	.protocol li p {
		color: var(--muted-foreground);
	}

	/* ── Header ─────────────────────────────────────────────── */
	header {
		position: sticky;
		top: 0;
		z-index: 10;
		border-bottom: 1px solid var(--border);
		background: var(--background);
	}

	.bar {
		display: flex;
		align-items: center;
		gap: 1.5rem;
		height: 3.5rem;
	}

	.wordmark {
		margin-right: auto;
		font-size: 1.125rem;
		font-weight: 650;
		letter-spacing: -0.03em;
		text-decoration: none;
	}

	.bar nav {
		display: flex;
		gap: 1.25rem;
		font-size: 0.875rem;
	}

	.bar nav a,
	footer nav a {
		color: var(--muted-foreground);
		text-decoration: none;
		transition: color 0.15s var(--ease);
	}

	.bar nav a:hover,
	footer nav a:hover {
		color: var(--foreground);
	}

	/* ── Hero ───────────────────────────────────────────────── */
	.intro {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 0.95fr);
		align-items: center;
		gap: clamp(2.5rem, 5vw, 4.5rem);
		padding-block: clamp(3rem, 7vw, 6rem);
	}

	h1 {
		font-size: clamp(2.75rem, 1.4rem + 4vw, 4.5rem);
		letter-spacing: -0.045em;
		line-height: 1;
	}

	.pitch p {
		max-width: 33em;
		margin-block: 1.5rem 2rem;
		font-size: 1.125rem;
	}

	/* ── Product ────────────────────────────────────────────── */
	.product {
		padding-block: 0;
	}

	.desktop {
		display: block;
		width: 100%;
		height: auto;
		border: 1px solid var(--border);
		border-radius: calc(var(--radius) + 4px);
	}

	/* ── Chat ───────────────────────────────────────────────── */
	.chat {
		display: grid;
		grid-template-columns: minmax(0, 1.4fr) minmax(0, 0.6fr);
		align-items: center;
		gap: clamp(2.5rem, 8vw, 7rem);
	}

	.copy > p {
		max-width: 36em;
		margin-top: 1.25rem;
	}

	.copy dl {
		margin-top: 2.5rem;
		border-top: 1px solid var(--border);
	}

	.copy dl > div {
		display: grid;
		grid-template-columns: 11rem minmax(0, 1fr);
		gap: 0.25rem 1.5rem;
		padding-block: 1.25rem;
		border-bottom: 1px solid var(--border);
	}

	.phone {
		justify-self: center;
		width: min(100%, 18rem);
		height: auto;
		border: 1px solid var(--border);
		border-radius: 1.75rem;
	}

	/* ── Ownership ──────────────────────────────────────────── */
	.ownership {
		padding-top: 0;
	}

	.split {
		display: grid;
		grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr);
		margin-top: 2.5rem;
		border: 1px solid var(--border);
		border-radius: calc(var(--radius) + 4px);
		background: var(--card);
	}

	.split > div {
		padding: clamp(1.25rem, 3vw, 2rem);
	}

	.stays {
		border-left: 1px solid var(--border);
	}

	.goes ul {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		margin-top: 1rem;
	}

	.goes li {
		padding: 0.3rem 0.8rem;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--muted);
		font-weight: 500;
	}

	.stays p {
		margin-top: 0.5rem;
	}

	.how {
		max-width: 46em;
		margin-top: 1.5rem;
	}

	/* ── Protocol ───────────────────────────────────────────── */
	.lead {
		display: grid;
		grid-template-columns: minmax(0, 0.9fr) minmax(0, 1.1fr);
		gap: 1.25rem clamp(2rem, 6vw, 5rem);
	}

	.did {
		margin-block: 2.5rem 0;
		padding: clamp(1.25rem, 3vw, 2rem);
		border: 1px solid var(--border);
		border-radius: calc(var(--radius) + 4px) calc(var(--radius) + 4px) 0 0;
		background: var(--muted);
		font-family: var(--mono);
		font-size: clamp(1rem, 0.6rem + 1.75vw, 1.7rem);
		font-weight: 500;
		line-height: 1.4;
		letter-spacing: -0.03em;
		overflow-wrap: anywhere;
	}

	.method {
		color: var(--muted-foreground);
	}

	.protocol ol {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		border: 1px solid var(--border);
		border-top: 0;
		border-radius: 0 0 calc(var(--radius) + 4px) calc(var(--radius) + 4px);
		background: var(--card);
	}

	.protocol li {
		padding: clamp(1.25rem, 3vw, 2rem);
	}

	.protocol li:nth-child(even) {
		border-left: 1px solid var(--border);
	}

	.protocol li:nth-child(n + 3) {
		border-top: 1px solid var(--border);
	}

	.protocol li p {
		max-width: 34em;
		margin-top: 0.35rem;
	}

	/* ── Self-host ──────────────────────────────────────────── */
	.host {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1.05fr);
		align-items: center;
		gap: clamp(2.5rem, 6vw, 5rem);
	}

	.host p {
		max-width: 36em;
		margin-top: 1.25rem;
	}

	.host .button {
		margin-top: 1.75rem;
	}

	pre {
		overflow-x: auto;
		margin: 0;
		padding: 1.5rem;
		border: 1px solid var(--border);
		border-radius: calc(var(--radius) + 4px);
		background: var(--muted);
		font-family: var(--mono);
		font-size: 0.8125rem;
		line-height: 1.8;
	}

	.comment {
		color: var(--muted-foreground);
	}

	/* ── Download ───────────────────────────────────────────── */
	.download {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1.05fr);
		align-items: center;
		gap: clamp(2.5rem, 6vw, 5rem);
		padding-top: 0;
	}

	.download p {
		max-width: 36em;
		margin-top: 1.25rem;
		color: var(--muted-foreground);
	}

	.download dl {
		border: 1px solid var(--border);
		border-radius: calc(var(--radius) + 4px);
	}

	.download dl > div {
		display: grid;
		grid-template-columns: 7rem minmax(0, 1fr);
		align-items: baseline;
		padding: 0.8rem 1.25rem;
	}

	.download dl > div + div {
		border-top: 1px solid var(--border);
	}

	.download dd {
		display: flex;
		flex-wrap: wrap;
		gap: 0.25rem 1rem;
		color: var(--muted-foreground);
	}

	.download dd a {
		color: var(--foreground);
	}

	/* ── Compare ────────────────────────────────────────────── */
	.compare > p {
		max-width: 42em;
		margin-top: 1.25rem;
	}

	.table {
		overflow-x: auto;
		margin-top: 2.5rem;
		border: 1px solid var(--border);
		border-radius: calc(var(--radius) + 4px);
	}

	table {
		width: 100%;
		min-width: 44rem;
		border-collapse: collapse;
		font-size: 0.875rem;
		line-height: 1.4;
		text-align: left;
	}

	th,
	td {
		padding: 0.8rem 1rem;
		border-bottom: 1px solid var(--border);
		vertical-align: top;
	}

	tbody tr:last-child > * {
		border-bottom: 0;
	}

	thead th,
	tbody th {
		font-weight: 500;
	}

	thead th:not(:nth-child(2)) {
		color: var(--muted-foreground);
	}

	tbody th {
		width: 27%;
	}

	thead th:nth-child(2),
	tbody td:nth-child(2) {
		background: var(--muted);
	}

	thead th:nth-child(2),
	td.yes {
		font-weight: 600;
	}

	td.no,
	td.soon,
	td.unknown {
		color: var(--muted-foreground);
	}

	.compare > .note {
		max-width: 52em;
		font-size: 0.875rem;
	}

	/* ── Footer ─────────────────────────────────────────────── */
	footer {
		display: grid;
		grid-template-columns: 1fr auto;
		align-items: center;
		gap: 1.5rem;
		padding-block: clamp(3rem, 6vw, 5rem) 2.5rem;
		border-top: 1px solid var(--border);
	}

	footer nav {
		display: flex;
		flex-wrap: wrap;
		grid-column: 1 / -1;
		gap: 0.5rem 1.5rem;
		margin-top: 2rem;
		font-size: 0.875rem;
	}

	/* ── Smaller screens ────────────────────────────────────── */
	@media (max-width: 900px) {
		.intro,
		.chat,
		.split,
		.lead,
		.host,
		.download,
		footer {
			grid-template-columns: minmax(0, 1fr);
		}

		.stays {
			border-top: 1px solid var(--border);
			border-left: 0;
		}
	}

	@media (max-width: 640px) {
		.bar nav {
			display: none;
		}

		.copy dl > div,
		.protocol ol {
			grid-template-columns: minmax(0, 1fr);
		}

		.protocol li:nth-child(even) {
			border-left: 0;
		}

		.protocol li:nth-child(n + 2) {
			border-top: 1px solid var(--border);
		}

		/* A five-column table doesn't fit a phone, so each row becomes a list. */
		.table {
			overflow: visible;
			border: 0;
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
			padding: 1.5rem 0 0.5rem;
			border: 0;
			font-size: 1rem;
			font-weight: 600;
		}

		td {
			display: grid;
			grid-template-columns: 5rem 1fr;
			gap: 0.75rem;
			padding: 0.6rem 0.75rem;
		}

		td::before {
			content: attr(data-app);
			color: var(--foreground);
			font-weight: 500;
		}

		tbody td:nth-child(2) {
			border-radius: calc(var(--radius) - 2px);
		}
	}
</style>
