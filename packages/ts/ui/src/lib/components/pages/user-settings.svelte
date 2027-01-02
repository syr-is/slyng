<script lang="ts">
	import { onDestroy, onMount, type Snippet } from 'svelte';
	import { afterNavigate, beforeNavigate, goto } from '$app/navigation';
	import { page } from '$app/state';
	import { toast } from 'svelte-sonner';
	import {
		User,
		Mic,
		Video,
		Volume2,
		Bell,
		ShieldCheck,
		ExternalLink,
		Plus,
		X,
		Handshake,
		Link2,
		Smile,
		Film,
		SlidersHorizontal,
		Radar,
		Download,
		Bot,
		LockKeyhole,
		Fingerprint
	} from '@lucide/svelte';
	import * as Avatar from '@slyng/ui/avatar';
	import { Button } from '@slyng/ui/button';
	import { Input } from '@slyng/ui/input';
	import * as Form from '@slyng/ui/form';
	import { Separator } from '@slyng/ui/separator';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import { z } from 'zod';
	import { getAuth } from '@slyng/app-core/stores/auth.svelte';
	import {
		resolveProfile,
		invalidateProfile,
		displayName,
		federatedHandle
	} from '@slyng/app-core/stores/profiles.svelte';
	import { getVoiceState } from '@slyng/app-core/voice/voice-state.svelte';
	import PushToTalkSettings from '@slyng/ui/fragments/push-to-talk-settings.svelte';
	import { setMicDevice, setCameraDevice } from '@slyng/app-core/voice/livekit-engine';
	import {
		getMediaSettings,
		setMicDeviceId,
		setCameraDeviceId,
		setSpeakerDeviceId,
		setEchoCancellation,
		setNoiseSuppression,
		setAutoGainControl,
		setRewindMinutes,
		REWIND_MINUTES,
		audioConstraints,
		videoConstraints
	} from '@slyng/app-core/stores/media-settings.svelte';
	import {
		enumerateMediaDevices,
		primeDevicePermissions,
		onDeviceChange,
		setAudioOutput,
		supportsSinkId,
		MediaUnavailableError,
		type DeviceLists
	} from '@slyng/app-core/utils/media-devices';
	import {
		loadTrustedDomains,
		addTrustedDomain,
		removeTrustedDomain,
		getTrustedDomainsList
	} from '@slyng/app-core/stores/trusted-domains.svelte';
	import SafeMedia from '@slyng/ui/fragments/safe-media.svelte';
	import SafeLink from '@slyng/ui/fragments/safe-link.svelte';
	import DeviceSelect from '@slyng/ui/fragments/settings/device-select.svelte';
	import AudioLevelMeter from '@slyng/ui/fragments/settings/audio-level-meter.svelte';
	import CameraPreview from '@slyng/ui/fragments/settings/camera-preview.svelte';
	import BotsPanel from '@slyng/ui/fragments/settings/bots-panel.svelte';
	import NotificationsPanel from '@slyng/ui/fragments/settings/notifications-panel.svelte';
	import RelationsPanel from '@slyng/ui/fragments/settings/relations-panel.svelte';
	import ApprovedConnections from '@slyng/ui/fragments/settings/approved-connections.svelte';
	import ConnectionsPanel from '@slyng/ui/fragments/settings/connections-panel.svelte';
	import ProfileEditor from '@slyng/ui/fragments/settings/profile-editor.svelte';
	import EmojiManager from '@slyng/ui/fragments/settings/emoji-manager.svelte';
	import GifManager from '@slyng/ui/fragments/settings/gif-manager.svelte';
	import InstanceIdentities from '@slyng/ui/fragments/settings/instance-identities.svelte';
	import InstanceManager from '@slyng/ui/fragments/settings/instance-manager.svelte';
	import SiteReports from '@slyng/ui/fragments/settings/site-reports.svelte';
	import InstanceUsers from '@slyng/ui/fragments/settings/instance-users.svelte';
	import DiscoveryPanel from '@slyng/ui/fragments/settings/discovery-panel.svelte';
	import DevicesPanel from '@slyng/ui/fragments/settings/devices-panel.svelte';
	import SecurityPanel from '@slyng/ui/fragments/settings/security-panel.svelte';
	import IdentityPanel from '@slyng/ui/fragments/settings/identity-panel.svelte';
	import SettingsLayout from '@slyng/ui/fragments/settings/settings-layout.svelte';
	import DiscardChangesDialog from '../fragments/discard-changes-dialog.svelte';
	import { loadAdminStatus } from '@slyng/app-core/stores/instance.svelte';
	import { originHost } from '@slyng/app-core/utils/proxy';
	import { isLocalIdentity } from '@slyng/app-core/upload/idp-upload';

	type Tab =
		| 'profile'
		| 'emoji'
		| 'gifs'
		| 'audio'
		| 'video'
		| 'notifications'
		| 'bots'
		| 'trusted'
		| 'relations'
		| 'connections'
		| 'discovery'
		| 'identity'
		| 'security'
		| 'updates'
		| 'instance';

	/** Only the desktop app updates itself, so it brings that tab along. */
	const { updates }: { updates?: Snippet } = $props();

	const auth = getAuth();
	const voice = getVoiceState();
	const settings = getMediaSettings();
	const trusted = getTrustedDomainsList();

	let activeTab = $state<Tab>('profile');

	// Unsaved profile edits (display name / bio) — reported by ProfileEditor.
	// Tab-switch and route navigation away from a dirty profile interpose a
	// discard confirm instead of silently vaporizing the edits.
	let profileDirty = $state(false);
	let showProfileDiscard = $state(false);
	let pendingTab = $state<Tab | null>(null);
	let pendingNavUrl = $state<string | null>(null);

	function switchTab(next: Tab) {
		if (next !== activeTab && activeTab === 'profile' && profileDirty) {
			pendingTab = next;
			pendingNavUrl = null;
			showProfileDiscard = true;
			return;
		}
		activeTab = next;
	}

	beforeNavigate((nav) => {
		if (activeTab !== 'profile' || !profileDirty) return;
		nav.cancel();
		// `leave` (tab close / hard reload) can only surface the browser's own
		// beforeunload prompt — cancel() above arms it; nothing more to do.
		if (nav.type === 'leave') return;
		pendingTab = null;
		pendingNavUrl = nav.to?.url
			? nav.to.url.pathname + nav.to.url.search + nav.to.url.hash
			: null;
		showProfileDiscard = true;
	});

	function keepEditingProfile() {
		showProfileDiscard = false;
		pendingTab = null;
		pendingNavUrl = null;
	}

	function discardProfileChanges() {
		showProfileDiscard = false;
		profileDirty = false;
		if (pendingTab) {
			activeTab = pendingTab;
			pendingTab = null;
		} else if (pendingNavUrl) {
			const url = pendingNavUrl;
			pendingNavUrl = null;
			goto(url);
		}
	}

	let devices = $state<DeviceLists>({ mics: [], cameras: [], speakers: [] });
	let mediaError = $state<string | null>(null);
	let permissionsPrimed = $state(false);

	// Live test streams — tied to the active tab so they release on navigation
	let micTestStream = $state<MediaStream | null>(null);
	let camPreviewStream = $state<MediaStream | null>(null);

	// `UpdateMyselfPolicyInputSchema.trusted_domains` is a `string[]`;
	// this form adds one host at a time, so the local schema models a
	// single hostname entry. The hostname rule is frontend-only — there's
	// no Rust struct for "one trusted-domain entry".
	const TrustedDomainSchema = z.object({
		host: z
			.string()
			.min(1, 'Enter a hostname')
			.regex(/^[a-z0-9.-]+(:\d+)?$/i, 'Looks malformed — use a bare hostname like example.com')
	});
	const trustedDomainForm = superForm(defaults(zod4(TrustedDomainSchema)), {
		SPA: true,
		validators: zod4Client(TrustedDomainSchema),
		onUpdate: async ({ form: f }) => {
			if (!f.valid) return;
			let cleaned = f.data.host.trim().toLowerCase();
			try {
				cleaned = new URL(cleaned.startsWith('http') ? cleaned : `https://${cleaned}`).host;
			} catch {
				/* keep raw — regex above already passed */
			}
			try {
				await addTrustedDomain(cleaned);
				f.data.host = '';
			} catch (err) {
				toast.error(err instanceof Error ? err.message : 'Failed to add trusted domain');
			}
		}
	});
	const { form: trustedDomainData, enhance: trustedDomainEnhance, submitting: trustedDomainSubmitting } =
		trustedDomainForm;

	const profile = $derived(resolveProfile(auth.identity?.did ?? '', auth.identity?.syr_instance_url));
	const profileName = $derived(displayName(profile, auth.identity?.did ?? ''));
	const profileHandle = $derived(federatedHandle(profile, auth.identity?.did ?? ''));

	// Whether this identity is hosted on the slyng instance we're talking to.
	// Local accounts edit their profile in-app; federated ones link out to syr.
	let isLocalAccount = $state(false);
	let isInstanceAdmin = $state(false);

	function refreshProfile() {
		if (!auth.identity?.did) return;
		invalidateProfile(auth.identity.did);
		resolveProfile(auth.identity.did, auth.identity.syr_instance_url);
	}

	onMount(async () => {
		isLocalAccount = await isLocalIdentity(auth.identity?.syr_instance_url);
		isInstanceAdmin = await loadAdminStatus();
		await loadTrustedDomains();
	});

	// Devices only have names once the camera and microphone are allowed. Nobody
	// who came for something else is asked for that.
	let askedForDevices = false;
	$effect(() => {
		if (askedForDevices || (activeTab !== 'audio' && activeTab !== 'video')) return;
		askedForDevices = true;
		void askForDevices();
	});
	async function askForDevices() {
		try {
			await primeDevicePermissions();
			permissionsPrimed = true;
		} catch (err) {
			if (err instanceof MediaUnavailableError) mediaError = err.message;
		}
		await refreshDevices();
	}

	async function refreshDevices() {
		try {
			devices = await enumerateMediaDevices();
		} catch (err) {
			mediaError = err instanceof Error ? err.message : 'Could not enumerate devices';
		}
	}

	const unsubDevices = onDeviceChange(() => { void refreshDevices(); });

	// AudioContexts and the speaker-test timeout that the Test Speakers
	// button creates are tracked here so onDestroy can clean them up if
	// the user navigates away mid-test. Browsers cap live AudioContexts
	// (~6 in Chrome) and rapid Test clicks during navigation could hit
	// that ceiling without this.
	let activeSpeakerCtx: AudioContext | null = null;
	let speakerTimeout: ReturnType<typeof setTimeout> | null = null;

	onDestroy(() => {
		unsubDevices();
		stopMicTest();
		stopCamPreview();
		if (speakerTimeout) {
			clearTimeout(speakerTimeout);
			speakerTimeout = null;
		}
		if (activeSpeakerCtx) {
			activeSpeakerCtx.close().catch(() => {});
			activeSpeakerCtx = null;
		}
	});

	$effect(() => {
		// Release test streams when leaving the tab they belong to
		if (activeTab !== 'audio') stopMicTest();
		if (activeTab !== 'video') stopCamPreview();
	});

	async function startMicTest() {
		stopMicTest();
		try {
			micTestStream = await navigator.mediaDevices.getUserMedia({
				audio: audioConstraints(),
				video: false
			});
		} catch (err) {
			toast.error((err as Error).message || 'Could not open microphone');
		}
	}

	function stopMicTest() {
		micTestStream?.getTracks().forEach((t) => t.stop());
		micTestStream = null;
	}

	async function startCamPreview() {
		stopCamPreview();
		try {
			camPreviewStream = await navigator.mediaDevices.getUserMedia({
				audio: false,
				video: videoConstraints()
			});
		} catch (err) {
			toast.error((err as Error).message || 'Could not open camera');
		}
	}

	function stopCamPreview() {
		camPreviewStream?.getTracks().forEach((t) => t.stop());
		camPreviewStream = null;
	}

	async function handleMicChange(id: string | undefined) {
		setMicDeviceId(id);
		if (micTestStream) await startMicTest(); // rebind to new device
		if (voice.inVoice) {
			try { await setMicDevice(); } catch (err) { toast.error((err as Error).message); }
		}
	}

	async function handleCameraChange(id: string | undefined) {
		setCameraDeviceId(id);
		if (camPreviewStream) await startCamPreview();
		if (voice.inVoice) {
			try { await setCameraDevice(); } catch { /* not camera-on; ignored */ }
		}
	}

	async function handleSpeakerChange(id: string | undefined) {
		setSpeakerDeviceId(id);
	}

	async function testSpeakers() {
		const audio = new Audio();
		if (settings.speakerDeviceId) {
			try { await setAudioOutput(audio, settings.speakerDeviceId); } catch { /* ignore */ }
		}
		// Short 440 Hz sine, generated inline so no asset dependency.
		// Stash ctx + timeout in module-level refs so onDestroy can
		// reclaim them if the user leaves the page within 500 ms.
		if (activeSpeakerCtx) activeSpeakerCtx.close().catch(() => {});
		if (speakerTimeout) clearTimeout(speakerTimeout);
		const ctx = new AudioContext();
		activeSpeakerCtx = ctx;
		const osc = ctx.createOscillator();
		const gain = ctx.createGain();
		osc.frequency.value = 440;
		gain.gain.value = 0.1;
		osc.connect(gain).connect(ctx.destination);
		osc.start();
		speakerTimeout = setTimeout(() => {
			osc.stop();
			ctx.close().catch(() => {});
			if (activeSpeakerCtx === ctx) activeSpeakerCtx = null;
			speakerTimeout = null;
		}, 500);
	}

	const tabs: { id: Tab; label: string; icon: typeof User }[] = $derived([
		{ id: 'profile', label: 'Profile', icon: User },
		{ id: 'emoji', label: 'Emoji', icon: Smile },
		{ id: 'gifs', label: 'GIFs', icon: Film },
		{ id: 'connections', label: 'Connections', icon: Link2 },
		{ id: 'bots', label: 'Bots', icon: Bot },
		...(isLocalAccount
			? [{ id: 'discovery' as Tab, label: 'Discovery', icon: Radar }]
			: []),
		{ id: 'identity', label: 'Export and import', icon: Fingerprint },
		{ id: 'security', label: 'Security', icon: LockKeyhole },
		{ id: 'relations', label: 'Privacy', icon: Handshake },
		{ id: 'audio', label: 'Audio', icon: Mic },
		{ id: 'video', label: 'Video', icon: Video },
		{ id: 'notifications', label: 'Notifications', icon: Bell },
		{ id: 'trusted', label: 'Trusted domains', icon: ShieldCheck },
		...(updates ? [{ id: 'updates' as Tab, label: 'Updates', icon: Download }] : []),
		// Instance admin control surface — only for admins on this instance.
		...(isInstanceAdmin
			? [{ id: 'instance' as Tab, label: 'Instance', icon: SlidersHorizontal }]
			: [])
	]);

	/** `/settings?tab=identity` opens that tab, also when Settings is already open. */
	function openLinkedTab(url: URL) {
		const linked = tabs.find((tab) => tab.id === url.searchParams.get('tab'));
		if (linked) switchTab(linked.id);
	}
	onMount(() => openLinkedTab(page.url));
	afterNavigate(({ to }) => to && openLinkedTab(to.url));
</script>

<SettingsLayout
	title="Settings"
	{tabs}
	active={activeTab}
	onSelect={switchTab}
	onBack={() => goto('/home')}
>
	{#if mediaError && activeTab !== 'profile' && activeTab !== 'trusted'}
		<div class="mb-4 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
			{mediaError}
		</div>
	{/if}

	{#if activeTab === 'profile'}
		<h1 class="mb-4 text-xl font-semibold">Profile</h1>
		<p class="mb-4 text-sm text-muted-foreground">
			{#if isLocalAccount}
				Your profile is hosted here on this instance.
			{:else}
				Your profile lives on your syr instance. Slyng only shows it.
			{/if}
		</p>

		<!-- Read-only preview: only for federated identities, which can't be
		     edited in-app. Local accounts edit below with live previews, so
		     showing this card too would duplicate every field. -->
		{#if !isLocalAccount}
			<div class="overflow-hidden rounded-lg border border-border bg-card">
				{#if profile.banner_url}
					<div class="relative h-32 w-full bg-muted">
						<SafeMedia src={profile.banner_url} as="img" class="h-full w-full object-cover" />
					</div>
				{/if}
				<div class="flex items-start gap-4 p-4 {profile.banner_url ? '-mt-10' : ''}">
					<Avatar.Root class="h-20 w-20 border-4 border-card shadow-md">
						{#if profile.avatar_url}
							<Avatar.Image src={profile.avatar_url} alt={profileName} />
						{/if}
						<Avatar.Fallback class="text-lg">
							{profileName.slice(0, 2).toUpperCase()}
						</Avatar.Fallback>
					</Avatar.Root>
					<div class="min-w-0 flex-1 pt-4">
						<h2 class="truncate text-lg font-semibold">{profileName}</h2>
						<p class="truncate font-mono text-xs text-muted-foreground">{profileHandle}</p>
					</div>
				</div>
				{#if profile.bio}
					<div class="border-t border-border px-4 py-3">
						<p class="whitespace-pre-wrap text-sm text-foreground/90">{profile.bio}</p>
					</div>
				{/if}
			</div>
		{/if}

		<div class="mt-4 space-y-2 rounded-lg border border-border bg-card p-4">
			{#if isLocalAccount}
				<!-- The federation handle (username@host) lived only on the
				     read-only preview card, which local accounts no longer see.
				     Surface it here so local users keep their public address. -->
				<div class="flex items-center justify-between text-xs">
					<span class="text-muted-foreground">Handle</span>
					<span class="truncate font-mono">{profileHandle}</span>
				</div>
			{/if}
			<div class="flex items-center justify-between text-xs">
				<span class="text-muted-foreground">DID</span>
				<span class="truncate font-mono">{auth.identity?.did ?? '—'}</span>
			</div>
			<div class="flex items-center justify-between text-xs">
				<span class="text-muted-foreground">Instance</span>
				<span class="truncate font-mono">{auth.identity?.syr_instance_url ?? '—'}</span>
			</div>
		</div>

		{#if isLocalAccount && auth.identity?.did}
			<div class="mt-6 rounded-lg border border-border bg-card p-4">
				<ProfileEditor
					did={auth.identity.did}
					instanceUrl={auth.identity.syr_instance_url}
					onUpdated={refreshProfile}
					onDirtyChange={(d: boolean) => (profileDirty = d)}
				/>
			</div>
		{:else if auth.identity?.syr_instance_url}
			<div class="mt-4">
				<SafeLink href={auth.identity.syr_instance_url} class="inline-flex">
					<Button variant="outline">
						<ExternalLink class="mr-1.5 h-4 w-4" />
						Edit on syr
					</Button>
				</SafeLink>
			</div>
		{/if}
	{/if}

	{#if activeTab === 'audio'}
		<h1 class="mb-4 text-xl font-semibold">Audio</h1>

		<section class="mb-6 space-y-2">
			<div class="flex items-center gap-2">
				<Mic class="h-4 w-4 text-muted-foreground" />
				<span class="text-sm font-medium">Input device</span>
			</div>
			<DeviceSelect
				devices={devices.mics}
				value={settings.micDeviceId}
				onSelect={handleMicChange}
			/>
			<div class="mt-3 space-y-2">
				<div class="flex items-center justify-between">
					<span class="text-xs text-muted-foreground">Input level</span>
					{#if micTestStream}
						<Button size="sm" variant="outline" onclick={stopMicTest}>Stop</Button>
					{:else}
						<Button size="sm" variant="outline" onclick={startMicTest}>Test microphone</Button>
					{/if}
				</div>
				<AudioLevelMeter stream={micTestStream} />
			</div>
		</section>

		<Separator class="my-6" />

		<section class="mb-6 space-y-2">
			<div class="flex items-center gap-2">
				<Volume2 class="h-4 w-4 text-muted-foreground" />
				<span class="text-sm font-medium">Output device</span>
			</div>
			{#if supportsSinkId()}
				<DeviceSelect
					devices={devices.speakers}
					value={settings.speakerDeviceId}
					onSelect={handleSpeakerChange}
				/>
				<Button size="sm" variant="outline" class="mt-2" onclick={testSpeakers}>
					Test speakers
				</Button>
			{:else}
				<p class="text-xs text-muted-foreground">
					Output device selection is not supported in this browser. Your system default is used.
				</p>
			{/if}
		</section>

		<Separator class="my-6" />

		<PushToTalkSettings />

		<Separator class="my-6" />

		<section class="space-y-2">
			<h2 class="text-sm font-medium">Input processing</h2>
			<p class="text-xs text-muted-foreground">Takes effect next time you join voice.</p>
			<label class="flex items-center justify-between py-1">
				<span class="text-sm">Echo cancellation</span>
				<input
					type="checkbox"
					checked={settings.echoCancellation}
					onchange={(e) => setEchoCancellation((e.currentTarget as HTMLInputElement).checked)}
					class="h-4 w-4 cursor-pointer accent-primary"
				/>
			</label>
			<label class="flex items-center justify-between py-1">
				<span class="text-sm">Noise suppression</span>
				<input
					type="checkbox"
					checked={settings.noiseSuppression}
					onchange={(e) => setNoiseSuppression((e.currentTarget as HTMLInputElement).checked)}
					class="h-4 w-4 cursor-pointer accent-primary"
				/>
			</label>
			<label class="flex items-center justify-between py-1">
				<span class="text-sm">Automatic gain control</span>
				<input
					type="checkbox"
					checked={settings.autoGainControl}
					onchange={(e) => setAutoGainControl((e.currentTarget as HTMLInputElement).checked)}
					class="h-4 w-4 cursor-pointer accent-primary"
				/>
			</label>
		</section>
	{/if}

	{#if activeTab === 'video'}
		<h1 class="mb-4 text-xl font-semibold">Video</h1>

		<section class="space-y-3">
			<div class="flex items-center gap-2">
				<Video class="h-4 w-4 text-muted-foreground" />
				<span class="text-sm font-medium">Camera</span>
			</div>
			<DeviceSelect
				devices={devices.cameras}
				value={settings.cameraDeviceId}
				onSelect={handleCameraChange}
			/>

			<div class="space-y-2">
				<div class="flex items-center justify-between">
					<span class="text-xs text-muted-foreground">Preview</span>
					{#if camPreviewStream}
						<Button size="sm" variant="outline" onclick={stopCamPreview}>Stop</Button>
					{:else}
						<Button size="sm" variant="outline" onclick={startCamPreview}>Start preview</Button>
					{/if}
				</div>
				<CameraPreview stream={camPreviewStream} />
			</div>
			<p class="text-xs text-muted-foreground">
				This preview is local. Turn the camera on in a voice channel to share it.
			</p>
		</section>

		<Separator class="my-6" />

		<label class="flex items-center justify-between gap-4">
			<span>
				<span class="block text-sm font-medium">Rewind live streams</span>
				<span class="block text-xs text-muted-foreground">
					While you watch, the last minutes stay in memory so that you can go back. More minutes
					need more memory.
				</span>
			</span>
			<select
				value={settings.rewindMinutes}
				onchange={(e) => setRewindMinutes(Number(e.currentTarget.value))}
				class="h-8 rounded-md border border-input bg-background px-2 text-sm"
			>
				{#each REWIND_MINUTES as minutes (minutes)}
					<option value={minutes}>{minutes ? `${minutes} minutes` : 'Off'}</option>
				{/each}
			</select>
		</label>
	{/if}

	{#if activeTab === 'notifications'}
		<h1 class="mb-4 text-xl font-semibold">Notifications</h1>
		<NotificationsPanel />
	{/if}

	{#if activeTab === 'bots'}
		<h1 class="mb-4 text-xl font-semibold">Bots</h1>
		<BotsPanel />
	{/if}

	{#if activeTab === 'emoji'}
		<h1 class="mb-4 text-xl font-semibold">Emoji</h1>
		<EmojiManager />
	{/if}

	{#if activeTab === 'gifs'}
		<h1 class="mb-4 text-xl font-semibold">GIFs</h1>
		<GifManager />
	{/if}

	{#if activeTab === 'instance' && isInstanceAdmin}
		<h1 class="mb-4 text-xl font-semibold">Instance</h1>
		<InstanceManager />
		<Separator class="my-6" />
		<SiteReports />
		<Separator class="my-6" />
		<InstanceIdentities />
		<Separator class="my-6" />
		<InstanceUsers />
	{/if}

	{#if activeTab === 'relations'}
		<h1 class="mb-4 text-xl font-semibold">Privacy</h1>
		<RelationsPanel />
	{/if}

	{#if activeTab === 'connections'}
		<h1 class="mb-4 text-xl font-semibold">Connections</h1>
		<ApprovedConnections />
		<h2 class="mt-8 mb-1 text-sm font-medium">Sites that sign for you</h2>
		<p class="mb-3 text-sm text-muted-foreground">
			These sites hold a key that your identity approved. A key you revoke stops working right away.
		</p>
		<ConnectionsPanel />
	{/if}

	{#if activeTab === 'discovery'}
		<DiscoveryPanel />
	{/if}

	{#if activeTab === 'identity'}
		{#if isLocalAccount}
			<IdentityPanel />
		{:else if auth.identity?.syr_instance_url}
			<h1 class="text-xl font-semibold">Export and import</h1>
			<p class="mt-1 mb-4 text-sm text-muted-foreground">
				Your profile, posts and files aren't stored here. They're on the server you signed in
				with, {originHost(auth.identity.syr_instance_url)}, so that's where you export them.
			</p>
			<SafeLink href={auth.identity.syr_instance_url} class="inline-flex">
				<Button variant="outline">
					<ExternalLink class="mr-1.5 h-4 w-4" />
					Open {originHost(auth.identity.syr_instance_url)}
				</Button>
			</SafeLink>
		{/if}
	{/if}

	{#if activeTab === 'updates'}
		<h1 class="mb-4 text-xl font-semibold">Updates</h1>
		{@render updates?.()}
	{/if}

	{#if activeTab === 'security'}
		<h1 class="mb-4 text-xl font-semibold">Security</h1>
		<DevicesPanel />
		{#if isLocalAccount}<SecurityPanel />{/if}
	{/if}

	{#if activeTab === 'trusted'}
		<h1 class="mb-2 text-xl font-semibold">Trusted domains</h1>
		<p class="mb-4 text-sm text-muted-foreground">
			Links to these domains skip the "Leaving slyng" confirmation.
		</p>

		<form method="POST" use:trustedDomainEnhance class="mb-4">
			<Form.Field form={trustedDomainForm} name="host">
				<div class="flex gap-2">
					<Form.Control>
						{#snippet children({ props })}
							<Input
								{...props}
								bind:value={$trustedDomainData.host}
								placeholder="example.com"
								class="flex-1"
							/>
						{/snippet}
					</Form.Control>
					<Form.Button disabled={$trustedDomainSubmitting}>
						<Plus class="mr-1 h-4 w-4" /> Add
					</Form.Button>
				</div>
				<Form.FieldErrors />
			</Form.Field>
		</form>

		<div class="space-y-1">
			{#each trusted.list as host (host)}
				<div class="flex items-center justify-between rounded-md border border-border bg-card px-3 py-2">
					<span class="truncate font-mono text-sm">{host}</span>
					<Button
						variant="ghost"
						size="icon"
						onclick={() => removeTrustedDomain(host)}
						title="Remove"
					>
						<X class="h-4 w-4" />
					</Button>
				</div>
			{/each}
			{#if trusted.list.length === 0}
				<p class="py-4 text-center text-sm text-muted-foreground">
					No trusted domains yet.
				</p>
			{/if}
		</div>
	{/if}
</SettingsLayout>

<DiscardChangesDialog
	open={showProfileDiscard}
	title="Discard profile changes?"
	description="Your unsaved display name and bio edits will be lost."
	onKeepEditing={keepEditingProfile}
	onDiscard={discardProfileChanges}
/>
