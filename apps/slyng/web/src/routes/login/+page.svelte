<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { Button } from '@slyng/ui/button';
	import { Input } from '@slyng/ui/input';
	import * as Form from '@slyng/ui/form';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import {
		LoginRequestSchema,
		LocalLoginRequestSchema,
		LocalRegisterFormSchema,
		type RegistrationInfo
	} from '@slyng/types';
	import { checkAuth } from '@slyng/app-core/stores/auth.svelte';
	import { api, apiReady } from '@slyng/app-core/api';
	import { apiUrl } from '@slyng/app-core/host';
	import { registerWithImport } from '@slyng/app-core/upload/identity-migration';
	import RecoverAccount from '@slyng/ui/fragments/recover-account.svelte';
	import RecoveryCode from '@slyng/ui/fragments/recovery-code.svelte';
	import SynerQr from '@slyng/ui/fragments/syner-qr.svelte';
	import { Loader2 } from '@lucide/svelte';
	import { onDestroy } from 'svelte';

	// ── Last-used auth prefs (smart defaults for returning users) ─────
	// Only the instance host + method are remembered — never a credential.
	const LAST_INSTANCE_KEY = 'slyng_last_instance_url';
	const LAST_METHOD_KEY = 'slyng_last_auth_method';

	function readLastAuthMethod(): 'syr' | 'local' {
		if (typeof localStorage === 'undefined') return 'local';
		try {
			return localStorage.getItem(LAST_METHOD_KEY) === 'syr' ? 'syr' : 'local';
		} catch {
			return 'local';
		}
	}

	function readLastInstanceUrl(): string {
		if (typeof localStorage === 'undefined') return '';
		try {
			return localStorage.getItem(LAST_INSTANCE_KEY) ?? '';
		} catch {
			return '';
		}
	}

	function rememberAuth(method: 'syr' | 'local', instanceUrl?: string) {
		if (typeof localStorage === 'undefined') return;
		try {
			localStorage.setItem(LAST_METHOD_KEY, method);
			if (instanceUrl) localStorage.setItem(LAST_INSTANCE_KEY, instanceUrl);
		} catch {
			/* quota / private mode */
		}
	}

	let activeTab = $state<'syr' | 'local'>(readLastAuthMethod());
	let localMode = $state<'login' | 'register' | 'recover' | 'import' | 'syner'>('login');
	let errorMsg = $state<string | null>(null);

	// Check for error from callback redirect
	const urlError = page.url.searchParams.get('error');
	if (urlError) errorMsg = decodeURIComponent(urlError);

	// Registration policy drives the local tab (invite field / closed notice)
	let regInfo = $state<RegistrationInfo | null>(null);
	$effect(() => {
		if (activeTab !== 'local' || regInfo) return;
		fetch(apiUrl('/auth/registration-info'))
			.then((r) => (r.ok ? r.json() : null))
			.then((d) => (regInfo = d))
			.catch(() => {});
	});

	/**
	 * Complete a local auth response: trade the one-shot bridge token for
	 * a session (same handoff the OAuth callback uses — the WASM client
	 * persists it), then enter the app.
	 */
	async function completeLocalAuth({
		bridge,
		recovery_code
	}: {
		bridge: string;
		recovery_code?: string;
	}) {
		rememberAuth('local');
		await apiReady;
		await api.auth.exchange(bridge);
		if (recovery_code) newRecoveryCode = recovery_code;
		else await enterApp();
	}

	/** Set right after sign-up, import or recovery, and shown once before the app opens. */
	let newRecoveryCode = $state<string | null>(null);

	async function enterApp() {
		const r = page.url.searchParams.get('redirect');
		await goto(r && r.startsWith('/') ? r : '/channels/@me', { replaceState: true });
	}

	// Returns true if redirected (authed); false → render login form
	const authCheck = (async () => {
		if (urlError) return false;
		const user = await checkAuth();
		if (user) {
			const r = page.url.searchParams.get('redirect');
			goto(r && r.startsWith('/') ? r : '/channels/@me', { replaceState: true });
			return true;
		}
		return false;
	})();

	// Reuse the API's input schema directly — `LoginRequestSchema` is
	// generated from `LoginRequest` in `packages/rust/slyng-types/`. The
	// post-redirect bridge step is the API's concern; here we just
	// validate the body shape before POSTing.
	const form = superForm(defaults(zod4(LoginRequestSchema)), {
		SPA: true,
		validators: zod4Client(LoginRequestSchema),
		onUpdate: async ({ form: f }) => {
			if (!f.valid) return;
			errorMsg = null;
			try {
				const postLoginRedirect = page.url.searchParams.get('redirect') ?? undefined;
				const res = await fetch(apiUrl('/auth/login'), {
					method: 'POST',
					credentials: 'include',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({
						instance_url: f.data.instance_url.trim(),
						redirect: postLoginRedirect
					})
				});

				const data = (await res.json()) as { consent_url?: string; message?: string };

				if (!res.ok) {
					errorMsg = data.message || 'Failed to connect';
					return;
				}

				// Redirect to syr consent page. The API accepted this instance
				// (it resolved a consent URL), so remember it for next visit.
				if (data.consent_url) {
					rememberAuth('syr', f.data.instance_url.trim());
					window.location.href = data.consent_url;
				}
			} catch (err) {
				errorMsg = err instanceof Error ? err.message : 'Connection failed';
			}
		}
	});
	const { form: formData, enhance, submitting } = form;

	// Prefill the instance field with the last successfully used host so a
	// returning user's path is one tap on "Continue with Syr".
	{
		const lastInstance = readLastInstanceUrl();
		if (lastInstance) $formData.instance_url = lastInstance;
	}

	// ── Local account forms ──────────────────────────────────────────

	const localLoginForm = superForm(defaults(zod4(LocalLoginRequestSchema)), {
		id: 'local-login',
		SPA: true,
		validators: zod4Client(LocalLoginRequestSchema),
		onUpdate: async ({ form: f }) => {
			if (!f.valid) return;
			errorMsg = null;
			try {
				const res = await fetch(apiUrl('/auth/local/login'), {
					method: 'POST',
					credentials: 'include',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify(f.data)
				});
				const data = (await res.json()) as {
					bridge?: string;
					recovery_code?: string;
					message?: string;
				};
				if (!res.ok || !data.bridge) {
					errorMsg = data.message || 'Sign-in failed';
					return;
				}
				await completeLocalAuth({ ...data, bridge: data.bridge });
			} catch (err) {
				errorMsg = err instanceof Error ? err.message : 'Connection failed';
			}
		}
	});
	const {
		form: localLoginData,
		enhance: localLoginEnhance,
		submitting: localLoginSubmitting
	} = localLoginForm;

	const localRegisterForm = superForm(defaults(zod4(LocalRegisterFormSchema)), {
		id: 'local-register',
		SPA: true,
		validators: zod4Client(LocalRegisterFormSchema),
		onSubmit: () => {
			// bind:value leaves '' when the invite field is typed then
			// cleared; '' fails the schema's min(1) while undefined passes
			// .optional(). Coerce before validation runs on final submit.
			if ($localRegisterData.invite_code === '') $localRegisterData.invite_code = undefined;
		},
		onUpdate: async ({ form: f }) => {
			if (!f.valid) {
				// Step 2 only renders the password fields, so errors on the
				// step-1 fields (or the whole form) would be invisible —
				// surface them in the error banner instead of failing silently.
				const hiddenErrors = [
					...(f.errors._errors ?? []),
					...(f.errors.username ?? []),
					...(f.errors.display_name ?? []),
					...(f.errors.invite_code ?? [])
				];
				if (hiddenErrors.length) errorMsg = hiddenErrors.join(' ');
				return;
			}
			errorMsg = null;
			try {
				const body: Record<string, string> = {
					username: f.data.username,
					password: f.data.password,
					display_name: f.data.display_name
				};
				if (f.data.invite_code) body.invite_code = f.data.invite_code;
				const res = await fetch(apiUrl('/auth/register'), {
					method: 'POST',
					credentials: 'include',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify(body)
				});
				const data = (await res.json()) as {
					bridge?: string;
					recovery_code?: string;
					message?: string;
				};
				if (!res.ok || !data.bridge) {
					errorMsg = data.message || 'Registration failed';
					return;
				}
				await completeLocalAuth({ ...data, bridge: data.bridge });
			} catch (err) {
				errorMsg = err instanceof Error ? err.message : 'Connection failed';
			}
		}
	});
	const {
		form: localRegisterData,
		enhance: localRegisterEnhance,
		submitting: localRegisterSubmitting
	} = localRegisterForm;

	// ── Two-step registration (identity → password) ──────────────────
	// Step "Instance" is already done by being here, so the progress
	// indicator never starts at 0%.
	let regStep = $state<1 | 2>(1);

	// Display-only: local identities are minted on this Slyng instance,
	// so the handle preview uses the host serving this page (the web app
	// is same-origin with the API).
	const identityHost = typeof window === 'undefined' ? '' : window.location.host;

	/** Fixing the first password should clear a mismatch shown under the second. */
	function recheckConfirmation() {
		if ($localRegisterData.confirm_password) void localRegisterForm.validate('confirm_password');
	}

	/** Advance to the password step once the identity fields validate. */
	async function continueToPassword() {
		// Same '' → undefined coercion as onSubmit: a typed-then-cleared
		// invite field must validate as "absent", not as an invalid code.
		if ($localRegisterData.invite_code === '') $localRegisterData.invite_code = undefined;
		const fields: Array<'username' | 'display_name' | 'invite_code'> = ['username', 'display_name'];
		// Always validate the invite code on invite-only instances so a bad
		// code blocks here, on step 1, where its field errors are visible.
		if (regInfo?.mode === 'invite_only') {
			fields.push('invite_code');
		}
		const results = await Promise.all(fields.map((name) => localRegisterForm.validate(name)));
		if (results.every((errs) => !errs?.length)) regStep = 2;
	}

	// ── Import identity (register-with-import; P11) ──────────────────────
	let importFile = $state<File | null>(null);
	let importUsername = $state('');
	let importPassword = $state('');
	let importInvite = $state('');
	let importing = $state(false);

	async function submitImport(e: Event) {
		e.preventDefault();
		if (!importFile || !importUsername || !importPassword || importing) return;
		errorMsg = null;
		importing = true;
		try {
			const session = await registerWithImport({
				file: importFile,
				username: importUsername.trim(),
				password: importPassword,
				inviteCode: importInvite.trim() || undefined
			});
			await completeLocalAuth(session);
		} catch (err) {
			errorMsg = err instanceof Error ? err.message : 'Import failed';
		}
		importing = false;
	}

	// ── Independent login (self-custody / Syner device; P10) ─────────────
	interface SynerLoginChallenge {
		challenge_id: string;
		message: string;
		deeplink_url: string;
		delegate_public_key: string;
		expires_in: number;
	}
	let synerDid = $state('');
	let synerChallenge = $state<SynerLoginChallenge | null>(null);
	let synerStarting = $state(false);
	let synerPollStopped = false;
	onDestroy(() => {
		synerPollStopped = true;
	});

	async function startSynerLogin(e: Event) {
		e.preventDefault();
		const did = synerDid.trim();
		if (!did || synerStarting) return;
		errorMsg = null;
		// Re-arm the poll loop: backing out of this sub-flow sets the flag true,
		// and without resetting it a second attempt would never poll.
		synerPollStopped = false;
		synerStarting = true;
		try {
			const res = await fetch(apiUrl('/auth/independent-login/challenge'), {
				method: 'POST',
				credentials: 'include',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ did })
			});
			const data = (await res.json()) as SynerLoginChallenge & {
				message?: string;
				error_description?: string;
			};
			if (!res.ok || !data.challenge_id) {
				errorMsg = data.error_description || data.message || 'Could not start device sign-in';
				synerStarting = false;
				return;
			}
			synerChallenge = data;
			void pollSynerLogin(data.challenge_id);
		} catch (err) {
			errorMsg = err instanceof Error ? err.message : 'Connection failed';
		}
		synerStarting = false;
	}

	async function pollSynerLogin(challengeId: string) {
		while (!synerPollStopped) {
			await new Promise((r) => setTimeout(r, 2500));
			if (synerPollStopped) return;
			try {
				const res = await fetch(
					apiUrl(`/auth/independent-login/status?challenge_id=${encodeURIComponent(challengeId)}`),
					{ credentials: 'include' }
				);
				if (!res.ok) continue;
				const data = (await res.json()) as { verified: boolean; bridge: string | null };
				if (data.verified && data.bridge) {
					synerPollStopped = true;
					await completeLocalAuth({ bridge: data.bridge });
					return;
				}
			} catch {
				// transient — keep polling
			}
		}
	}
</script>

{#await authCheck}
	<!-- Same centered spinner-card treatment as the native app's
	     "Completing sign-in…" state, so both surfaces report system
	     status identically. -->
	<div class="flex min-h-screen items-center justify-center bg-background p-6">
		<div
			class="w-full max-w-md space-y-4 rounded-lg border border-border bg-card p-6 text-center shadow-sm"
		>
			<div class="flex justify-center">
				<Loader2 class="size-8 animate-spin text-primary" />
			</div>
			<div class="space-y-1">
				<h1 class="text-xl font-semibold tracking-tight">Checking your session…</h1>
				<p class="text-sm text-muted-foreground">
					You'll be taken straight in if you're already signed in.
				</p>
			</div>
		</div>
	</div>
{:then redirected}
	{#if newRecoveryCode}
		<div class="flex min-h-screen items-center justify-center bg-background p-4">
			<div class="w-full max-w-md rounded-lg border border-border bg-card p-6 shadow-sm">
				<RecoveryCode code={newRecoveryCode} onDone={enterApp} />
			</div>
		</div>
	{:else if !redirected}
		<div class="flex min-h-screen flex-col items-center justify-center bg-background p-4">
			<div class="mx-auto w-full max-w-md space-y-6">
				<div class="space-y-2 text-center">
					<h1 class="text-3xl font-bold tracking-tight text-foreground">Sign in to Slyng</h1>
					<p class="text-sm text-muted-foreground">
						Connect with your syr identity or create a local account
					</p>
				</div>

				<!-- Tab switcher -->
				<div class="flex rounded-lg border border-border">
					<button
						class="flex-1 rounded-l-lg px-4 py-2 text-sm font-medium transition-colors {activeTab ===
						'syr'
							? 'bg-primary text-primary-foreground'
							: 'text-muted-foreground hover:text-foreground'}"
						onclick={() => (activeTab = 'syr')}
					>
						Sign in via Syr
					</button>
					<button
						class="flex-1 rounded-r-lg px-4 py-2 text-sm font-medium transition-colors {activeTab ===
						'local'
							? 'bg-primary text-primary-foreground'
							: 'text-muted-foreground hover:text-foreground'}"
						onclick={() => (activeTab = 'local')}
					>
						Local account
					</button>
				</div>

				{#if errorMsg}
					<div
						class="rounded-md border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive"
					>
						{errorMsg}
					</div>
				{/if}

				<!-- Both panels share a min-height and pin their primary button to
				     the bottom, so switching the Syr / Local tabs doesn't reflow
				     the card or move the submit button. -->
				{#if activeTab === 'syr'}
					<form method="POST" use:enhance class="flex min-h-[29rem] flex-col space-y-4">
						<Form.Field {form} name="instance_url">
							<Form.Control>
								{#snippet children({ props })}
									<Form.Label>Instance URL</Form.Label>
									<Input
										{...props}
										type="text"
										placeholder="syr.example.com"
										bind:value={$formData.instance_url}
										onfocus={(e) => e.currentTarget.select()}
										disabled={$submitting}
									/>
								{/snippet}
							</Form.Control>
							<Form.Description>
								Enter your syr instance URL. You'll sign in there and authorize Slyng.
							</Form.Description>
							<Form.FieldErrors />
						</Form.Field>

						<Form.Button class="mt-auto w-full" disabled={$submitting}>
							{#if $submitting}<Loader2
									class="mr-2 size-4 animate-spin"
								/>Connecting…{:else}Continue with Syr{/if}
						</Form.Button>
					</form>
				{/if}

				{#if activeTab === 'local'}
					<div class="flex min-h-[29rem] flex-col space-y-4">
						<div class="rounded-md border border-border bg-muted/50 p-3">
							<p class="text-xs text-muted-foreground">
								Local accounts get a full syr identity hosted on this Slyng instance — a did:syr,
								signing keys, and a profile usable across the syr federation.
							</p>
						</div>

						<!-- Sign in / Create account toggle (hidden in the device / import
						     sub-flows, which have their own back links) -->
						{#if localMode === 'login' || localMode === 'register'}
							<div class="flex justify-center gap-4 text-sm">
								<button
									class="font-medium transition-colors {localMode === 'login'
										? 'text-foreground underline underline-offset-4'
										: 'text-muted-foreground hover:text-foreground'}"
									onclick={() => (localMode = 'login')}
								>
									Sign in
								</button>
								<button
									class="font-medium transition-colors {localMode === 'register'
										? 'text-foreground underline underline-offset-4'
										: 'text-muted-foreground hover:text-foreground'}"
									onclick={() => (localMode = 'register')}
								>
									New account
								</button>
							</div>
						{/if}

						{#if localMode === 'login'}
							<form method="POST" use:localLoginEnhance class="flex flex-1 flex-col space-y-4">
								<Form.Field form={localLoginForm} name="username">
									<Form.Control>
										{#snippet children({ props })}
											<Form.Label>Username</Form.Label>
											<Input
												{...props}
												type="text"
												autocomplete="username"
												bind:value={$localLoginData.username}
												disabled={$localLoginSubmitting}
											/>
										{/snippet}
									</Form.Control>
									<Form.FieldErrors />
								</Form.Field>
								<Form.Field form={localLoginForm} name="password">
									<Form.Control>
										{#snippet children({ props })}
											<Form.Label>Password</Form.Label>
											<Input
												{...props}
												type="password"
												autocomplete="current-password"
												bind:value={$localLoginData.password}
												disabled={$localLoginSubmitting}
											/>
										{/snippet}
									</Form.Control>
									<Form.FieldErrors />
								</Form.Field>
								<Form.Button class="mt-auto w-full" disabled={$localLoginSubmitting}>
									{#if $localLoginSubmitting}<Loader2 class="mr-2 size-4 animate-spin" />Signing in…{:else}Sign
										in{/if}
								</Form.Button>
								<button
									type="button"
									class="text-center text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
									onclick={() => {
										errorMsg = null;
										localMode = 'recover';
									}}
								>
									Forgot your password?
								</button>
								<button
									type="button"
									class="text-center text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
									onclick={() => (localMode = 'syner')}
								>
									Hold your own key? Sign in with your device
								</button>
							</form>
						{:else if localMode === 'recover'}
							<RecoverAccount
								onRecovered={completeLocalAuth}
								onBack={() => (localMode = 'login')}
							/>
						{:else if localMode === 'syner'}
							<form onsubmit={startSynerLogin} class="flex flex-1 flex-col space-y-4">
								<div class="rounded-md border border-border bg-muted/50 p-3">
									<p class="text-xs text-muted-foreground">
										Self-custody sign-in: enter your <code>did:syr</code> and approve on the device that
										holds your key. No password is stored here.
									</p>
								</div>
								{#if !synerChallenge}
									<label class="space-y-1.5">
										<span class="text-sm font-medium">Your DID</span>
										<Input
											type="text"
											placeholder="did:syr:…"
											bind:value={synerDid}
											disabled={synerStarting}
										/>
									</label>
									<button
										type="submit"
										disabled={synerStarting || !synerDid.trim()}
										class="mt-auto flex w-full items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
									>
										{#if synerStarting}<Loader2
												class="mr-2 size-4 animate-spin"
											/>Preparing…{:else}Continue{/if}
									</button>
								{:else}
									<div class="flex flex-1 flex-col items-center justify-center gap-4">
										<SynerQr
											deeplinkUrl={synerChallenge.deeplink_url}
											delegateKey={synerChallenge.delegate_public_key}
										/>
									</div>
								{/if}
								<button
									type="button"
									class="text-center text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
									onclick={() => {
										synerChallenge = null;
										synerPollStopped = true;
										localMode = 'login';
									}}
								>
									← Back to sign in
								</button>
							</form>
						{:else if localMode === 'import'}
							<form onsubmit={submitImport} class="flex flex-1 flex-col space-y-4">
								<div class="rounded-md border border-border bg-muted/50 p-3">
									<p class="text-xs text-muted-foreground">
										Bring an identity you exported elsewhere. Your DID, profile, posts, and media
										are restored here under a new username; sign in afterwards with the same
										password.
									</p>
								</div>
								<label class="space-y-1.5">
									<span class="text-sm font-medium">Identity bundle (.zip)</span>
									<input
										type="file"
										accept=".zip,application/zip"
										onchange={(e) => (importFile = e.currentTarget.files?.[0] ?? null)}
										disabled={importing}
										class="block w-full text-sm text-muted-foreground file:mr-3 file:rounded-md file:border-0 file:bg-primary file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-primary-foreground"
									/>
								</label>
								<label class="space-y-1.5">
									<span class="text-sm font-medium">New username</span>
									<Input
										type="text"
										placeholder="your_handle"
										bind:value={importUsername}
										disabled={importing}
									/>
								</label>
								<label class="space-y-1.5">
									<span class="text-sm font-medium">Password</span>
									<Input
										type="password"
										autocomplete="current-password"
										placeholder="Your existing identity password"
										bind:value={importPassword}
										disabled={importing}
									/>
								</label>
								{#if regInfo?.mode === 'invite_only'}
									<label class="space-y-1.5">
										<span class="text-sm font-medium">Invite code</span>
										<Input type="text" bind:value={importInvite} disabled={importing} />
									</label>
								{/if}
								<button
									type="submit"
									disabled={importing || !importFile || !importUsername || !importPassword}
									class="mt-auto flex w-full items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
								>
									{#if importing}<Loader2 class="mr-2 size-4 animate-spin" />Importing…{:else}Import
										& sign in{/if}
								</button>
								<button
									type="button"
									class="text-center text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
									onclick={() => (localMode = 'register')}
								>
									← Back to registration
								</button>
							</form>
						{:else if regInfo?.mode === 'closed'}
							<div class="rounded-md border border-border bg-muted/50 p-3 text-center">
								<p class="text-sm text-muted-foreground">
									Registration is closed on this instance.
								</p>
							</div>
						{:else}
							{#snippet identityPreview()}
								<!-- Live identity preview: the handle they're building, on this host -->
								<div
									class="flex items-center gap-2.5 rounded-md border border-border bg-muted/50 px-3 py-2"
								>
									<div
										class="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/15 text-sm font-semibold text-primary"
									>
										{($localRegisterData.username || '?').slice(0, 1).toUpperCase()}
									</div>
									<div class="min-w-0 flex-1">
										<p class="truncate text-sm font-medium text-foreground">
											{$localRegisterData.display_name || 'Your new identity'}
										</p>
										<p class="truncate font-mono text-xs text-muted-foreground">
											{$localRegisterData.username || 'you'}{identityHost ? `@${identityHost}` : ''}
										</p>
									</div>
								</div>
							{/snippet}
							<div class="flex flex-1 flex-col space-y-4">
								<!-- 3-segment progress: "Instance" is already done by being
								     here, so the bar never starts at 0%. -->
								<div class="space-y-1.5">
									<div class="flex gap-1.5">
										<div class="h-1.5 flex-1 rounded-full bg-primary"></div>
										<div
											class="h-1.5 flex-1 rounded-full {regStep === 2 ? 'bg-primary' : 'bg-border'}"
										></div>
										<div
											class="h-1.5 flex-1 rounded-full {$localRegisterSubmitting
												? 'bg-primary'
												: 'bg-border'}"
										></div>
									</div>
									<div class="flex justify-between text-[11px] font-medium">
										<span class="text-primary">Instance ✓</span>
										<span class={regStep === 2 ? 'text-primary' : 'text-muted-foreground'}>
											Identity{regStep === 2 ? ' ✓' : ''}
										</span>
										<span class="text-muted-foreground">Password</span>
									</div>
								</div>
								{#if regStep === 1}
									<form
										onsubmit={(e) => {
											e.preventDefault();
											void continueToPassword();
										}}
										class="flex flex-1 flex-col space-y-4"
									>
										{@render identityPreview()}
										<Form.Field form={localRegisterForm} name="username">
											<Form.Control>
												{#snippet children({ props })}
													<Form.Label>Username</Form.Label>
													<Input
														{...props}
														type="text"
														autocomplete="username"
														placeholder="your_handle"
														bind:value={$localRegisterData.username}
														disabled={$localRegisterSubmitting}
													/>
												{/snippet}
											</Form.Control>
											<Form.FieldErrors />
										</Form.Field>
										<Form.Field form={localRegisterForm} name="display_name">
											<Form.Control>
												{#snippet children({ props })}
													<Form.Label>Display name</Form.Label>
													<Input
														{...props}
														type="text"
														bind:value={$localRegisterData.display_name}
														disabled={$localRegisterSubmitting}
													/>
												{/snippet}
											</Form.Control>
											<Form.FieldErrors />
										</Form.Field>
										{#if regInfo?.mode === 'invite_only'}
											<Form.Field form={localRegisterForm} name="invite_code">
												<Form.Control>
													{#snippet children({ props })}
														<Form.Label>Invite code</Form.Label>
														<Input
															{...props}
															type="text"
															bind:value={$localRegisterData.invite_code}
															disabled={$localRegisterSubmitting}
														/>
													{/snippet}
												</Form.Control>
												<Form.FieldErrors />
											</Form.Field>
										{/if}
										<Button type="submit" class="mt-auto w-full">Continue</Button>
										<button
											type="button"
											class="text-center text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
											onclick={() => (localMode = 'import')}
										>
											Already have an identity? Import it
										</button>
									</form>
								{:else}
									<form
										method="POST"
										use:localRegisterEnhance
										class="flex flex-1 flex-col space-y-4"
									>
										{@render identityPreview()}
										<Form.Field form={localRegisterForm} name="password">
											<Form.Control>
												{#snippet children({ props })}
													<Form.Label>Password</Form.Label>
													<Input
														{...props}
														type="password"
														autocomplete="new-password"
														bind:value={$localRegisterData.password}
														onblur={recheckConfirmation}
														disabled={$localRegisterSubmitting}
													/>
												{/snippet}
											</Form.Control>
											<Form.Description>
												At least 8 characters with an uppercase letter, a lowercase letter, and a
												number. It also protects your identity's signing key.
											</Form.Description>
											<Form.FieldErrors />
										</Form.Field>
										<Form.Field form={localRegisterForm} name="confirm_password">
											<Form.Control>
												{#snippet children({ props })}
													<Form.Label>Confirm password</Form.Label>
													<Input
														{...props}
														type="password"
														autocomplete="new-password"
														bind:value={$localRegisterData.confirm_password}
														disabled={$localRegisterSubmitting}
													/>
												{/snippet}
											</Form.Control>
											<Form.FieldErrors />
										</Form.Field>
										<Form.Button class="mt-auto w-full" disabled={$localRegisterSubmitting}>
											{#if $localRegisterSubmitting}<Loader2
													class="mr-2 size-4 animate-spin"
												/>Creating identity…{:else}Continue{/if}
										</Form.Button>
										<button
											type="button"
											class="text-center text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
											onclick={() => (regStep = 1)}
										>
											← Back
										</button>
									</form>
								{/if}
							</div>
						{/if}
					</div>
				{/if}
			</div>
		</div>
	{/if}
{/await}
