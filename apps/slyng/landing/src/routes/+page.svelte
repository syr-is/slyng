<script lang="ts">
	import Sling from '$lib/sling.svelte';
	import { apps, checked, rows, sources } from '$lib/compare';

	const app = 'https://app.slyng.gg';
	const docs = 'https://docs.slyng.gg';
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
		},
		{ system: 'iPhone', files: [['Download the .ipa', 'Slyng-ios.ipa']] }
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
			<a href={docs}>Docs</a>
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
				account is a key, not a row in someone's database, so you can move it to any Slyng server
				that takes new people, including your own.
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
					Voice rooms, video and screen sharing, always end-to-end encrypted. Compare a short code
					to be sure nobody is listening in. Direct and group messages, threads, polls, replies,
					mentions and search.
				</dd>
			</div>
			<div>
				<dt>Run a community</dt>
				<dd>
					Roles with permissions per channel and per category, invites limited to one person or one
					server, timeouts, slow mode, reports and an audit log.
				</dd>
			</div>
			<div>
				<dt>Build a bot</dt>
				<dd>
					Slash commands, buttons and pop-up forms, or a bot that plays video in a voice room. Write
					it in Node and run it on your own computer. <a href="{docs}/bots"
						>Start with an example.</a
					>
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
					Browser notifications for what you choose, even with the tab closed. Add a passkey on the
					web, or a code from your phone, as a second step, and keep a recovery code for a forgotten
					password.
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
				<li>Files in your library</li>
				<li>Emoji and GIFs</li>
				<li>Comments</li>
				<li>Follows</li>
			</ul>
		</div>
		<div class="stays">
			<h3>Stays with the community</h3>
			<p>
				Channel messages and direct messages live on the server they were sent on, because they're a
				shared conversation and not only yours. Whoever runs that server can read them. In a direct
				message between two people you can turn on encryption, and from then on they can't.
			</p>
		</div>
	</div>
	<p class="how">
		On the server that holds your account, go to Settings, then Export and import. Your file is put
		together in the background, so you can carry on chatting, and Slyng tells you when it's ready to
		download. On the new server, choose "Already have an identity? Import it" and pick a username.
		With a password account the file is signed with your key, and the new server checks that
		signature and every file before letting you in. Your posts and files then arrive in the
		background too. Most servers take files up to 2 GB.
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
			<h3>They don't copy your profile</h3>
			<p>
				Your name and picture are fetched from your own server when they're needed. Change them once
				and other servers pick it up.
			</p>
		</li>
		<li>
			<h3>They don't see who's looking</h3>
			<p>
				Pictures and profiles from other servers load through yours, so those servers don't get your
				IP address. Video players like YouTube, and the GIF picker, do connect directly.
			</p>
		</li>
		<li>
			<h3>You choose who holds the key</h3>
			<p>
				Let your server hold it, encrypted with your password, or keep it on your own device with a
				separate signing app. When you sign in to somebody else's server, your key has to approve
				it.
			</p>
		</li>
	</ol>
</section>

<section class="host" id="self-host">
	<div>
		<h2>Your server, your rules</h2>
		<p>
			Slyng ships as ready-made images for Intel, AMD and ARM machines, so there's nothing to
			compile. One Compose file starts the app, the database and the voice server. Uploads go to
			Cloudflare R2 or to storage you run yourself.
		</p>
		<p>
			Keep sign-ups open, or close them. People on other servers can still sign in with the ID they
			already have.
		</p>
		<a class="button" href="{docs}/hosting">Read the hosting guide</a>
	</div>
	<pre aria-label="Commands to start a Slyng server"><code
			><span class="comment"># get the Compose file</span>
git clone https://github.com/syr-is/slyng
cd slyng

<span class="comment"># copy the settings, then edit .env: domain, secrets, storage</span>
cp .env.example .env

<span class="comment"># start it, with your reverse proxy on the same Docker network</span>
docker compose -f docker-compose.prod.yml up -d</code
		></pre>
</section>

<section class="download" id="download">
	<div>
		<h2>In the browser, or an app of its own</h2>
		<p>
			There's nothing to install to get started, on a computer or a phone. The apps connect to any
			Slyng server you like, and on a computer a push-to-talk key such as F8 can work while you're
			in another window (not on Linux with Wayland).
		</p>
		<p>
			On Android, use your browser for now. Calls may not work in the Linux app, so use your browser
			for those too. Windows warns you about the installer the first time: choose More info, then
			Run anyway.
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
	</dl>
	<div class="guides">
		<div>
			<h3>Opening it on a Mac</h3>
			<p>
				Your Mac blocks Slyng the first time. That's because we are not notarised by Apple yet, so
				you have to allow it yourself.
			</p>
			<ol>
				<li>Drag Slyng to Applications and open it. Close the warning.</li>
				<li>
					Open System Settings, then Privacy &amp; Security, and scroll down to the message about
					Slyng.
				</li>
				<li>Choose Open Anyway, then Open. Your Mac remembers it from then on.</li>
			</ol>
			<p>
				<a href="https://support.apple.com/en-us/102445">Apple's page about this warning</a>
			</p>
		</div>
		<div>
			<h3>Installing it on an iPhone</h3>
			<p>
				Slyng isn't in the App Store yet. You can install it with SideStore or AltStore, which sign
				it with your own Apple account. It needs iOS 15.4 or later.
			</p>
			<ol>
				<li>
					Set up <a href="https://docs.sidestore.io/docs/installation/prerequisites">SideStore</a>,
					which needs a computer once, or <a href="https://faq.altstore.io">AltStore Classic</a>,
					which needs one on the same Wi-Fi each time.
				</li>
				<li>From iOS 16 on, turn on Developer Mode in Settings, under Privacy &amp; Security.</li>
				<li>Download the .ipa on your phone and add it in the store's My Apps tab.</li>
			</ol>
			<p>
				With a free Apple account, refresh it in the store every 7 days or it stops opening. Apple
				allows three apps like this at a time.
			</p>
		</div>
	</div>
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

<section class="next" id="next">
	<h2>New in 1.4</h2>
	<dl>
		<div>
			<dt>Keys for the long run</dt>
			<dd>
				Calls and encrypted messages use keys made to hold up against quantum computers as well.
				<a href="{docs}/specs/post-quantum">Post-quantum keys</a>
			</dd>
		</div>
		<div>
			<dt>Dashboards made by bots</dt>
			<dd>
				Open a bot's own page in a channel, a call or a direct message. It learns who you are only
				if you agree. <a href="{docs}/bots/dashboards">Dashboards</a>
			</dd>
		</div>
		<div>
			<dt>Better streams</dt>
			<dd>
				Pick the quality, the language and the subtitles of a video that a bot plays, and rewind
				live ones if you missed something. <a href="{docs}/using/calls">Calls</a>
			</dd>
		</div>
		<div>
			<dt>Search that keeps up</dt>
			<dd>
				Results stay beside the chat, with filters for people, channels, dates and files.
				<a href="{docs}/using/messages">Search</a>
			</dd>
		</div>
		<div>
			<dt>Bots you can build together</dt>
			<dd>
				Make a team, try changes in a sandbox, and propose them for the live bot. In TypeScript or
				Python. <a href="{docs}/bots">Bots</a>
			</dd>
		</div>
		<div>
			<dt>Your account elsewhere</dt>
			<dd>
				Sign in to other websites with Slyng, and see and end everything you allowed in one place.
				<a href="{docs}/bots/sign-in">Sign in with Slyng</a>
			</dd>
		</div>
	</dl>
</section>

<footer>
	<h2>Bring your people.</h2>
	<div class="actions">
		<a class="button" href={app}>Open Slyng</a>
		<a class="button quiet" href="{docs}/roadmap">See what's next</a>
	</div>
	<nav aria-label="Footer">
		<a href={repo}>Source code</a>
		<a href={docs}>Docs</a>
		<a href="{docs}/hosting">Self-hosting</a>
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

	.guides {
		display: grid;
		grid-column: 1 / -1;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 2.5rem clamp(2.5rem, 6vw, 5rem);
	}

	.guides p,
	.guides ol {
		margin-top: 0.75rem;
		color: var(--muted-foreground);
	}

	.guides ol {
		padding-left: 1.25rem;
		list-style: decimal;
	}

	.guides li + li {
		margin-top: 0.5rem;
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
	.next > p {
		max-width: 38em;
		margin: 1rem 0 0;
	}

	.next dl {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 26rem), 1fr));
		gap: 1.75rem 3rem;
		margin: 2.25rem 0 0;
	}

	.next dd {
		margin: 0.3rem 0 0;
	}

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
		.guides,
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
