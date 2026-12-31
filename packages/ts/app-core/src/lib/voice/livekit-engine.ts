/**
 * LiveKit voice engine — replaces the custom WebRTC mesh.
 *
 * LiveKit handles all media routing (SFU), ICE/DTLS, codec negotiation,
 * and simulcast. Same code path on web and native — Tauri's WKWebView
 * has full WebRTC support; the macOS shell registers `tauri://` as a
 * secure context and grants media-capture permission via the
 * `WKUIDelegate` so `getUserMedia` works inside the WebView (see
 * `src-tauri/src/macos_webview.rs`). No Rust-side capture or encoding
 * pipeline is involved any more.
 */

import {
	Room,
	RoomEvent,
	Track,
	RemoteTrack,
	RemoteTrackPublication,
	RemoteParticipant,
	Participant,
	type TrackPublication
} from 'livekit-client';
import { SvelteMap } from 'svelte/reactivity';
import { WsOp } from '@slyng/types';
import { send } from '../stores/ws.svelte';
import { getVoiceState, setCallRights, setVoiceChannel, setSelfMute, setSelfDeaf, addLocalUserToChannel, removeLocalUser } from './voice-state.svelte';
import { listenForTalkKey, isTalking } from './push-to-talk.svelte';
import { audioConstraints, getMediaSettings, videoConstraints } from '../stores/media-settings.svelte';
import { getAuth } from '../stores/auth.svelte';
import { api } from '../api';
import { CallEncryption } from './call-encryption.svelte';

// ── State ──

let room: Room | null = null;
let encryption: CallEncryption | null = null;
let currentChannelId: string | null = null;
let muted = false;
let deafened = false;
let stopTalkKey: (() => void) | null = null;
const audioElements = new Map<string, HTMLMediaElement>();

function selfDid(): string {
	return getAuth().identity?.did ?? '';
}

// ── Errors ──

export class MicPermissionError extends Error {
	constructor(public readonly reason: 'denied' | 'no_device' | 'unknown', message: string) {
		super(message);
	}
}

export class ScreenSharePermissionError extends Error {
	constructor(public readonly reason: 'denied' | 'unknown', message: string) {
		super(message);
	}
}

export class CameraPermissionError extends Error {
	constructor(public readonly reason: 'denied' | 'no_device' | 'unknown', message: string) {
		super(message);
	}
}

// ── Room lifecycle ──

export async function joinVoiceChannel(channelId: string): Promise<void> {
	if (currentChannelId) await leaveVoiceChannel();

	const securing = await CallEncryption.create(channelId, selfDid());
	let access: Awaited<ReturnType<typeof api.voice.token>>;
	try {
		access = await api.voice.token(channelId, securing.publicKey, securing.pqKeyHash);
	} catch (err) {
		securing.stop();
		throw err;
	}
	const { token, url } = access;

	room = new Room({
		adaptiveStream: true,
		dynacast: true,
		// `encryption` would encrypt data messages too, and those are how the
		// keys arrive. They are sealed already.
		e2ee: { keyProvider: securing.keyProvider, worker: securing.worker }
	});
	encryption = securing;
	await encryption.attach(room);

	wireRoomEvents(room);

	try {
		await room.connect(url, token);
	} catch (err) {
		room = null;
		stopEncryption();
		throw new MicPermissionError('unknown', (err as Error).message || 'Failed to connect');
	}

	readRights(room);
	const mayTalk = micAllowed();
	if (mayTalk) try {
		// Published already muted for push-to-talk: switching it off afterwards
		// would let the first moment through.
		const [mic] = await room.localParticipant.createTracks({ audio: true });
		if (getMediaSettings().pushToTalk) await mic.mute();
		await room.localParticipant.publishTrack(mic);
	} catch (err) {
		void room.disconnect();
		room = null;
		stopEncryption();
		const e = err as DOMException;
		if (e.name === 'NotAllowedError')
			throw new MicPermissionError('denied', 'Microphone access denied');
		if (e.name === 'NotFoundError')
			throw new MicPermissionError('no_device', 'No microphone found');
		throw new MicPermissionError('unknown', e.message || 'Could not access microphone');
	}

	currentChannelId = channelId;
	setVoiceChannel(channelId);
	// Whoever could only listen so far opens the microphone themselves later.
	muted = !mayTalk;
	setSelfMute(muted);
	setSelfDeaf(false);
	deafened = false;
	stopTalkKey = listenForTalkKey(applyMic);

	const did = selfDid();
	if (did) addLocalUserToChannel(channelId, did);

	dispatchLocalStream(room.localParticipant.getTrackPublication(Track.Source.Microphone)?.track?.mediaStream ?? null);

	send({ op: WsOp.VOICE_STATE_UPDATE, d: { channel_id: channelId, self_mute: muted, self_deaf: false, has_camera: false, has_screen: false } });
}

/** LiveKit holds people to these, whatever this app does. */
function readRights({ localParticipant }: Room) {
	const granted = localParticipant.permissions;
	if (!granted) return setCallRights();
	const sources = granted.canPublishSources.map(Track.sourceFromProto);
	setCallRights({
		speak: granted.canPublish,
		muted: granted.canPublish && sources.length > 0 && !sources.includes(Track.Source.Microphone),
		deafened: !granted.canSubscribe
	});
}
function micAllowed(): boolean {
	const { speak, muted } = getVoiceState().rights;
	return speak && !muted;
}

function stopEncryption() {
	encryption?.stop();
	encryption = null;
}

export async function leaveVoiceChannel(): Promise<void> {
	// Forget the room first: disconnecting fires `Disconnected`, which calls
	// back into here when the server ended the call for us.
	stopTalkKey?.();
	stopTalkKey = null;
	const leaving = room;
	room = null;
	void leaving?.disconnect();
	stopEncryption();

	// Clear all remote streams + audio elements + speaking state
	for (const [, el] of audioElements) { el.pause(); el.remove(); }
	audioElements.clear();
	speakingMap.clear();
	for (const key of [...activeRemoteVideos.keys()]) {
		const [uid, src] = key.split(':') as [string, VideoSource];
		dispatchRemoteVideo(uid, src, null);
	}
	for (const uid of [...activeRemoteAudios.keys()]) dispatchRemoteAudio(uid, null);

	dispatchLocalStream(null);
	dispatchLocalVideo();

	send({ op: WsOp.VOICE_STATE_UPDATE, d: { channel_id: null } });
	currentChannelId = null;
	deafened = false;

	const did = selfDid();
	if (did) removeLocalUser(did);

	setVoiceChannel(null);
	setCallRights();
}

// ── Audio controls ──

/**
 * Open or close the microphone to match mute, deafen and push-to-talk. Not
 * holding the key isn't being muted, so other people aren't told about it.
 */
export function applyMic() {
	if (!room) return;
	const waiting = getMediaSettings().pushToTalk && !isTalking();
	const open = micAllowed() && !muted && !deafened && !waiting;
	room.localParticipant
		.setMicrophoneEnabled(open)
		.catch((err: unknown) => console.warn('[voice] could not switch the microphone', err));
}

function setDeafened(next: boolean) {
	deafened = next;
	for (const [, el] of audioElements) el.muted = next;
}

export function toggleMute(): boolean {
	if (!room) return false;
	muted = !muted;
	// Unmuting lifts deafen too
	if (!muted && deafened) setDeafened(false);
	applyMic();
	broadcastState(muted, deafened);
	return muted;
}

export function toggleDeafen(): boolean {
	if (!room) return false;
	setDeafened(!deafened);
	// Deafen implies mute
	muted = deafened;
	applyMic();
	broadcastState(muted, deafened);
	return deafened;
}

function broadcastState(selfMute: boolean, selfDeaf: boolean) {
	if (!currentChannelId) return;
	send({ op: WsOp.VOICE_STATE_UPDATE, d: { channel_id: currentChannelId, self_mute: selfMute, self_deaf: selfDeaf, has_camera: isCameraOn(), has_screen: isScreenSharing() } });
}

export function isMuted(): boolean {
	return !room || muted;
}

export function isDeafened(): boolean { return deafened; }
export function getCurrentChannel(): string | null { return currentChannelId; }
export function getConnectedPeers(): string[] {
	if (!room) return [];
	return [...room.remoteParticipants.values()].map((p) => p.identity);
}

// ── Video controls ──

export async function startCamera(): Promise<void> {
	if (!room || !currentChannelId) throw new Error('Not in a voice channel');
	if (isCameraOn()) return;
	try {
		await room.localParticipant.setCameraEnabled(true);
	} catch (err) {
		const e = err as DOMException;
		if (e.name === 'NotAllowedError') throw new CameraPermissionError('denied', 'Camera denied');
		if (e.name === 'NotFoundError') throw new CameraPermissionError('no_device', 'No camera');
		throw new CameraPermissionError('unknown', e.message);
	}
	notifyVideoState();
	dispatchLocalVideo();
}

export async function stopCamera(): Promise<void> {
	if (!room) return;
	await room.localParticipant.setCameraEnabled(false);
	notifyVideoState();
	dispatchLocalVideo();
}

export function isCameraOn(): boolean {
	if (!room) return false;
	const pub = room.localParticipant.getTrackPublication(Track.Source.Camera);
	return !!pub && !pub.isMuted;
}

export async function startScreenShare(): Promise<void> {
	if (!room || !currentChannelId) throw new Error('Not in a voice channel');
	if (isScreenSharing()) return;
	try {
		await room.localParticipant.setScreenShareEnabled(true, { audio: true });
	} catch (err) {
		const e = err as DOMException;
		if (e.name === 'NotAllowedError') throw new ScreenSharePermissionError('denied', 'Permission denied');
		throw new ScreenSharePermissionError('unknown', e.message || 'Capture failed');
	}
	notifyVideoState();
	dispatchLocalVideo();
}

export async function stopScreenShare(): Promise<void> {
	if (!room) return;
	await room.localParticipant.setScreenShareEnabled(false);
	notifyVideoState();
	dispatchLocalVideo();
}

export function isScreenSharing(): boolean {
	if (!room) return false;
	const pub = room.localParticipant.getTrackPublication(Track.Source.ScreenShare);
	return !!pub && !pub.isMuted;
}

/**
 * `getDisplayMedia` is desktop-browser-only — Android WebView, iOS
 * WKWebView, macOS WKWebView, and the WebKitGTK Tauri builds without
 * media-stream features all return `undefined` for it. The voice
 * controls hide the screen-share button when this returns false.
 */
export function isScreenShareSupported(): boolean {
	return typeof navigator.mediaDevices?.getDisplayMedia === 'function';
}

function notifyVideoState() {
	if (!currentChannelId) return;
	send({ op: WsOp.VOICE_STATE_UPDATE, d: { channel_id: currentChannelId, has_camera: isCameraOn(), has_screen: isScreenSharing() } });
}

// ── Device switching ──

export async function setMicDevice(): Promise<void> {
	if (!room) return;
	const settings = audioConstraints();
	const deviceId = (settings as any).deviceId?.exact ?? (settings as any).deviceId;
	if (deviceId) await room.switchActiveDevice('audioinput', deviceId);
}

export async function setCameraDevice(): Promise<void> {
	if (!room) return;
	const settings = videoConstraints();
	const deviceId = (settings as any).deviceId?.exact ?? (settings as any).deviceId;
	if (deviceId) await room.switchActiveDevice('videoinput', deviceId);
}

// ── Stream dispatchers ──

export type VideoSource = 'camera' | 'screen';
export type VideoStreamKey = `${string}:${VideoSource}`;
type VideoListener = (key: VideoStreamKey, userId: string, source: VideoSource, stream: MediaStream | null) => void;
type AudioListener = (userId: string, stream: MediaStream | null) => void;
type LocalStreamListener = (stream: MediaStream | null) => void;

const videoListeners = new Set<VideoListener>();
const activeRemoteVideos = new Map<VideoStreamKey, MediaStream>();
const activeRemoteAudios = new Map<string, MediaStream>();
const remoteAudioListeners = new Set<AudioListener>();
const localStreamListeners = new Set<LocalStreamListener>();
const localVideoListeners = new Set<LocalStreamListener>();

export function onRemoteVideo(fn: VideoListener): () => void {
	videoListeners.add(fn);
	for (const [key, stream] of activeRemoteVideos) {
		const [uid, src] = key.split(':') as [string, VideoSource];
		fn(key, uid, src, stream);
	}
	return () => videoListeners.delete(fn);
}

export function onRemoteAudio(fn: AudioListener): () => void {
	remoteAudioListeners.add(fn);
	for (const [userId, stream] of activeRemoteAudios) fn(userId, stream);
	return () => remoteAudioListeners.delete(fn);
}

export function onLocalStream(fn: LocalStreamListener): () => void {
	localStreamListeners.add(fn);
	const micPub = room?.localParticipant.getTrackPublication(Track.Source.Microphone);
	fn(micPub?.track?.mediaStream ?? null);
	return () => localStreamListeners.delete(fn);
}

export function onLocalVideo(fn: LocalStreamListener): () => void {
	localVideoListeners.add(fn);
	fn(getLocalVideoStream());
	return () => localVideoListeners.delete(fn);
}

export function getRemoteVideoStreams(): Map<VideoStreamKey, MediaStream> { return new Map(activeRemoteVideos); }
export function getRemoteAudioElement(_userId: string): HTMLAudioElement | undefined { return undefined; }

function getLocalVideoStream(): MediaStream | null {
	if (!room) return null;
	// Prefer camera for the local video preview (self-tile in voice room).
	// Screen share renders in the separate screen-share overlay.
	// Treat muted publications as "no stream" so toggling the camera
	// off restores the avatar fallback in the voice tile.
	const camPub = room.localParticipant.getTrackPublication(Track.Source.Camera);
	if (camPub && !camPub.isMuted && camPub.track?.mediaStream) return camPub.track.mediaStream;
	const screenPub = room.localParticipant.getTrackPublication(Track.Source.ScreenShare);
	if (screenPub && !screenPub.isMuted && screenPub.track?.mediaStream) return screenPub.track.mediaStream;
	return null;
}

export function getLocalScreenStream(): MediaStream | null {
	if (!room) return null;
	const pub = room.localParticipant.getTrackPublication(Track.Source.ScreenShare);
	if (pub?.isMuted) return null;
	return pub?.track?.mediaStream ?? null;
}

export function getLocalCameraStream(): MediaStream | null {
	if (!room) return null;
	const pub = room.localParticipant.getTrackPublication(Track.Source.Camera);
	if (pub?.isMuted) return null;
	return pub?.track?.mediaStream ?? null;
}

function dispatchRemoteVideo(userId: string, source: VideoSource, stream: MediaStream | null) {
	const key: VideoStreamKey = `${userId}:${source}`;
	if (stream) activeRemoteVideos.set(key, stream);
	else activeRemoteVideos.delete(key);
	for (const fn of videoListeners) fn(key, userId, source, stream);
}

function dispatchRemoteAudio(userId: string, stream: MediaStream | null) {
	if (stream) activeRemoteAudios.set(userId, stream);
	else activeRemoteAudios.delete(userId);
	for (const fn of remoteAudioListeners) fn(userId, stream);
}

function dispatchLocalStream(stream: MediaStream | null) {
	for (const fn of localStreamListeners) fn(stream);
}

function dispatchLocalVideo() {
	const s = getLocalVideoStream();
	for (const fn of localVideoListeners) fn(s);
}

// ── LiveKit room event wiring ──

function wireRoomEvents(r: Room) {
	r.on(RoomEvent.TrackSubscribed, (track: RemoteTrack, pub: RemoteTrackPublication, participant: RemoteParticipant) => {
		const uid = participant.identity;
		if (track.kind === Track.Kind.Audio) {
			// LiveKit goes by the name of a track, so whoever is muted could send
			// sound and call it a picture.
			if (pub.source === Track.Source.Camera || pub.source === Track.Source.ScreenShare) return;
			// Attach creates a DOM <audio> element and starts playback
			const el = track.attach();
			el.style.display = 'none';
			document.body.appendChild(el);
			audioElements.set(uid, el);
			if (deafened) el.muted = true;
			dispatchRemoteAudio(uid, track.mediaStream ?? null);
		} else if (track.kind === Track.Kind.Video) {
			const source: VideoSource = pub.source === Track.Source.ScreenShare ? 'screen' : 'camera';
			dispatchRemoteVideo(uid, source, track.mediaStream ?? null);
		}
	});

	r.on(RoomEvent.TrackUnsubscribed, (track: RemoteTrack, _pub: RemoteTrackPublication, participant: RemoteParticipant) => {
		const uid = participant.identity;
		if (track.kind === Track.Kind.Audio) {
			const el = audioElements.get(uid);
			if (el) { el.pause(); el.remove(); audioElements.delete(uid); }
			dispatchRemoteAudio(uid, null);
		} else if (track.kind === Track.Kind.Video) {
			const source: VideoSource = _pub.source === Track.Source.ScreenShare ? 'screen' : 'camera';
			dispatchRemoteVideo(uid, source, null);
		}
	});

	r.on(RoomEvent.ParticipantDisconnected, (participant: RemoteParticipant) => {
		const uid = participant.identity;
		dispatchRemoteVideo(uid, 'camera', null);
		dispatchRemoteVideo(uid, 'screen', null);
		dispatchRemoteAudio(uid, null);
	});

	r.on(RoomEvent.Disconnected, () => {
		// Still our room, so we didn't hang up: removed by a moderator, or the
		// connection was lost for good. Leave properly so the app shows it.
		if (r === room) {
			void leaveVoiceChannel();
			return;
		}
		for (const key of [...activeRemoteVideos.keys()]) {
			const [uid, src] = key.split(':') as [string, VideoSource];
			dispatchRemoteVideo(uid, src, null);
		}
		for (const uid of [...activeRemoteAudios.keys()]) dispatchRemoteAudio(uid, null);
		dispatchLocalStream(null);
		dispatchLocalVideo();
	});

	r.on(RoomEvent.LocalTrackPublished, () => {
		dispatchLocalVideo();
		const micPub = r.localParticipant.getTrackPublication(Track.Source.Microphone);
		dispatchLocalStream(micPub?.track?.mediaStream ?? null);
	});

	r.on(RoomEvent.LocalTrackUnpublished, () => {
		dispatchLocalVideo();
		// Also when the server ended it, because of a role or a moderator.
		if (r === room) notifyVideoState();
	});

	r.on(RoomEvent.ParticipantPermissionsChanged, (_before, participant: Participant) => {
		if (!participant.isLocal || r !== room) return;
		readRights(r);
		applyMic();
	});

	// `setCameraEnabled(false)` (and the equivalent for screen share)
	// MUTES the publication on the LiveKit side instead of unpublishing
	// it, so peers — and our own self-tile — don't see a fresh
	// TrackUnsubscribed event. We have to listen for `TrackMuted` /
	// `TrackUnmuted` and clear the dispatched stream so the voice tile
	// falls back to the avatar (and re-shows the video on unmute).
	r.on(RoomEvent.TrackMuted, (publication: TrackPublication, participant: Participant) => {
		if (publication.kind !== Track.Kind.Video) return;
		if (participant.isLocal) {
			dispatchLocalVideo();
			return;
		}
		const source: VideoSource = publication.source === Track.Source.ScreenShare ? 'screen' : 'camera';
		dispatchRemoteVideo(participant.identity, source, null);
	});

	r.on(RoomEvent.TrackUnmuted, (publication: TrackPublication, participant: Participant) => {
		if (publication.kind !== Track.Kind.Video) return;
		if (participant.isLocal) {
			dispatchLocalVideo();
			return;
		}
		const source: VideoSource = publication.source === Track.Source.ScreenShare ? 'screen' : 'camera';
		const stream = publication.track?.mediaStream ?? null;
		dispatchRemoteVideo(participant.identity, source, stream);
	});

	r.on(RoomEvent.ActiveSpeakersChanged, (speakers: Participant[]) => {
		const active = new Set(speakers.map((s) => s.identity));
		// Mark all current speakers, clear everyone else
		for (const [uid] of speakingMap) {
			if (!active.has(uid)) speakingMap.set(uid, false);
		}
		for (const s of speakers) {
			speakingMap.set(s.identity, true);
		}
	});
}

// ── Speaking detection ──
// Reactive SvelteMap so Svelte components re-render when speaking state changes.
const speakingMap = new SvelteMap<string, boolean>();

export function isSpeaking(participantId: string): boolean {
	return speakingMap.get(participantId) ?? false;
}

export function getSpeakingMap(): SvelteMap<string, boolean> { return speakingMap; }

export function getRoom(): Room | null { return room; }
