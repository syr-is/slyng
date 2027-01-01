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
	AudioPresets,
	Room,
	RoomEvent,
	Track,
	RemoteTrack,
	RemoteTrackPublication,
	RemoteParticipant,
	Participant,
	type LocalTrackPublication,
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
import { CallEncryption, getCallSecurity } from './call-encryption.svelte';
import { getRewind, REWINDABLE_SHARE, stopRewind, stopRewinds, syncShare, watchRewinds } from './rewind.svelte';
import { forgetStream, forgetStreams, isStreamTrack, receiveForStream, syncStream, watchStreams } from './stream-viewer.svelte';

// ── State ──

let room: Room | null = null;
let encryption: CallEncryption | null = null;
let currentChannelId: string | null = null;
let muted = false;
let deafened = false;
let stopTalkKey: (() => void) | null = null;
/** By track, as the same person can send their microphone and their screen's sound. */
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
	watchRewinds({
		tap: securing.tap,
		loudness: (did) => (deafened ? 0 : getSharedVolume(did)),
		silence: setLoudness
	});
	watchStreams({
		room,
		box: securing.box,
		show: (did, stream) => dispatchRemoteVideo(did, 'screen', stream),
		hasKey: (did) => getCallSecurity().members.some((m) => m.did === did && m.ready)
	});

	try {
		// We ask for each track ourselves: a stream has more than we want.
		await room.connect(url, token, { autoSubscribe: false });
		for (const participant of room.remoteParticipants.values()) take(participant);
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
	clearInterval(wholePictures);
	fileStopped();
	stopEncryption();

	// Clear all remote streams + audio elements + speaking state
	for (const [, el] of audioElements) { el.pause(); el.remove(); }
	audioElements.clear();
	forgetStreams();
	stopRewinds();
	speakingMap.clear();
	for (const key of [...activeRemoteVideos.keys()]) {
		const [uid, src] = key.split(':') as [string, VideoSource];
		dispatchRemoteVideo(uid, src, null);
	}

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
	for (const did of room?.remoteParticipants.keys() ?? []) setLoudness(did);
}

/** How loud someone's shared screen, file or stream is, from 0 to 1. Not their voice. */
const sharedVolumes = new SvelteMap<string, number>();

export function getSharedVolume(did: string): number {
	return sharedVolumes.get(did) ?? 1;
}

export function setSharedVolume(did: string, volume: number) {
	sharedVolumes.set(did, volume);
	setLoudness(did);
}

/** Of what someone shares. Quiet while you watch something from before. */
function setLoudness(did: string, silent = !!getRewind(did)?.behind) {
	for (const pub of room?.remoteParticipants.get(did)?.trackPublications.values() ?? []) {
		const el = audioElements.get(pub.trackSid);
		if (!el || pub.source !== Track.Source.ScreenShareAudio) continue;
		el.volume = getSharedVolume(did);
		el.muted = deafened || silent;
	}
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

export interface ShareQuality {
	/** Of the picture, in lines. */
	height: number;
	/** Pictures a second. */
	fps: number;
}

/** Bits per second, at 30 pictures a second. */
const SHARE_BITRATES: Record<number, number> = { 480: 1_000_000, 720: 2_000_000, 1080: 5_000_000 };

const shareEncoding = ({ height, fps }: ShareQuality) => ({
	// Twice the pictures don't need twice the data, as they differ less.
	maxBitrate: Math.round(SHARE_BITRATES[height] * Math.sqrt(fps / 30)),
	maxFramerate: fps
});

/** While a file is shared: how big, and what to do when that is over. */
let sharedFile: { height: number; sound?: MediaStreamTrack; onStop(): void } | null = null;

function fileStopped() {
	const file = sharedFile;
	sharedFile = null;
	file?.onStop();
}

/**
 * One can only go back to a whole picture. Browsers send those when someone
 * new watches, which may be never.
 */
const WHOLE_PICTURE_MS = 4000;
let wholePictures: ReturnType<typeof setInterval> | undefined;

function sendWholePicture(): void {
	const { track } = room?.localParticipant.getTrackPublication(Track.Source.ScreenShare) ?? {};
	if (!track?.sender) return clearInterval(wholePictures);
	if (track.sender.transform) return encryption?.sendWholePicture(track.mediaStreamID);
	const parameters = track.sender.getParameters();
	const encodingOptions = parameters.encodings.map(() => ({ keyFrame: true }));
	track.sender
		.setParameters(parameters, { encodingOptions } as RTCSetParameterOptions)
		.catch(() => {});
}

/** `rewindable` lets viewers go back in it, each for themselves. */
export async function startScreenShare(quality: ShareQuality, rewindable = false): Promise<void> {
	if (!room || !currentChannelId) throw new Error('Not in a voice channel');
	if (isScreenSharing()) return;
	const resolution = {
		width: Math.round((quality.height * 16) / 9),
		height: quality.height,
		frameRate: quality.fps
	};
	try {
		await room.localParticipant.setScreenShareEnabled(
			true,
			{ audio: true, resolution },
			{
				screenShareEncoding: shareEncoding(quality),
				...(rewindable && { name: REWINDABLE_SHARE })
			}
		);
	} catch (err) {
		const e = err as DOMException;
		if (e.name === 'NotAllowedError') throw new ScreenSharePermissionError('denied', 'Permission denied');
		throw new ScreenSharePermissionError('unknown', e.message || 'Capture failed');
	}
	clearInterval(wholePictures);
	if (rewindable) wholePictures = setInterval(sendWholePicture, WHOLE_PICTURE_MS);
	notifyVideoState();
	dispatchLocalVideo();
}

/** Shares what a file plays, where others see and hear a shared screen. */
export async function shareStream(
	stream: MediaStream,
	quality: ShareQuality,
	onStop: () => void
): Promise<void> {
	if (!room || !currentChannelId) throw new Error('Not in a voice channel');
	const { localParticipant } = room;
	const [picture] = stream.getVideoTracks();
	const [sound] = stream.getAudioTracks();
	// Nobody goes back in a file.
	clearInterval(wholePictures);
	sharedFile = { height: quality.height, sound, onStop };
	try {
		await localParticipant.publishTrack(picture, {
			source: Track.Source.ScreenShare,
			simulcast: false,
			screenShareEncoding: shareEncoding(quality)
		});
		await publishFileSound();
	} catch (err) {
		await stopScreenShare();
		throw err;
	}
	notifyVideoState();
	dispatchLocalVideo();
}

/** Also after a moderator's mute, which ends the track that was sent. */
async function publishFileSound(): Promise<void> {
	const { sound } = sharedFile ?? {};
	if (!room || !sound || !micAllowed()) return;
	if (room.localParticipant.getTrackPublication(Track.Source.ScreenShareAudio)) return;
	await room.localParticipant.publishTrack(sound.clone(), {
		source: Track.Source.ScreenShareAudio,
		// It is not a voice, so silence and stereo matter.
		dtx: false,
		forceStereo: true,
		audioPreset: AudioPresets.musicStereo
	});
}

/** A file can't be asked for a smaller picture, as a screen can. */
async function shrinkFile({ source, track }: LocalTrackPublication): Promise<void> {
	if (!sharedFile || source !== Track.Source.ScreenShare || !track?.sender) return;
	const { width = 0, height = 0 } = track.mediaStreamTrack.getSettings();
	const parameters = track.sender.getParameters();
	for (const encoding of parameters.encodings) {
		encoding.scaleResolutionDownBy = Math.max(1, Math.min(width, height) / sharedFile.height);
	}
	await track.sender.setParameters(parameters);
}

export async function stopScreenShare(): Promise<void> {
	if (!room) return;
	clearInterval(wholePictures);
	await room.localParticipant.setScreenShareEnabled(false);
	fileStopped();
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
type LocalStreamListener = (stream: MediaStream | null) => void;

const videoListeners = new Set<VideoListener>();
const activeRemoteVideos = new Map<VideoStreamKey, MediaStream>();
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

function dispatchLocalStream(stream: MediaStream | null) {
	for (const fn of localStreamListeners) fn(stream);
}

function dispatchLocalVideo() {
	const s = getLocalVideoStream();
	for (const fn of localVideoListeners) fn(s);
}

// ── LiveKit room event wiring ──

/** Everything someone sends, except that a stream first says what it has. */
function take(participant: RemoteParticipant) {
	for (const pub of participant.trackPublications.values()) {
		if (!isStreamTrack(pub) && !pub.isSubscribed) pub.setSubscribed(true);
	}
	syncStream(participant);
}

function wireRoomEvents(r: Room) {
	r.on(RoomEvent.TrackPublished, (_pub: RemoteTrackPublication, participant: RemoteParticipant) => take(participant));
	r.on(RoomEvent.Reconnected, () => r.remoteParticipants.forEach(take));
	r.on(RoomEvent.TrackUnpublished, (_pub: RemoteTrackPublication, participant: RemoteParticipant) => {
		syncStream(participant);
		syncShare(participant);
	});
	r.on(RoomEvent.DataReceived, (data: Uint8Array, participant?: RemoteParticipant, _kind?: unknown, topic?: string) => {
		if (participant) receiveForStream(participant.identity, topic, data);
	});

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
			audioElements.set(pub.trackSid, el);
			if (deafened) el.muted = true;
			setLoudness(uid);
		} else if (track.kind === Track.Kind.Video && !isStreamTrack(pub)) {
			const source: VideoSource = pub.source === Track.Source.ScreenShare ? 'screen' : 'camera';
			dispatchRemoteVideo(uid, source, track.mediaStream ?? null);
		}
		// What is kept to go back to begins with the first picture.
		syncStream(participant);
		syncShare(participant);
	});

	r.on(RoomEvent.TrackUnsubscribed, (track: RemoteTrack, _pub: RemoteTrackPublication, participant: RemoteParticipant) => {
		const uid = participant.identity;
		if (track.kind === Track.Kind.Audio) {
			const el = audioElements.get(_pub.trackSid);
			if (el) { el.pause(); el.remove(); audioElements.delete(_pub.trackSid); }
		} else if (track.kind === Track.Kind.Video && !isStreamTrack(_pub)) {
			const source: VideoSource = _pub.source === Track.Source.ScreenShare ? 'screen' : 'camera';
			dispatchRemoteVideo(uid, source, null);
		}
		syncShare(participant);
	});

	r.on(RoomEvent.ParticipantDisconnected, (participant: RemoteParticipant) => {
		const uid = participant.identity;
		forgetStream(uid);
		stopRewind(uid);
		dispatchRemoteVideo(uid, 'camera', null);
		dispatchRemoteVideo(uid, 'screen', null);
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
		dispatchLocalStream(null);
		dispatchLocalVideo();
	});

	r.on(RoomEvent.LocalTrackPublished, (pub) => {
		void shrinkFile(pub).catch(() => {});
		dispatchLocalVideo();
		const micPub = r.localParticipant.getTrackPublication(Track.Source.Microphone);
		dispatchLocalStream(micPub?.track?.mediaStream ?? null);
	});

	r.on(RoomEvent.LocalTrackUnpublished, ({ source }) => {
		if (source === Track.Source.ScreenShare) fileStopped();
		dispatchLocalVideo();
		// Also when the server ended it, because of a role or a moderator.
		if (r === room) notifyVideoState();
	});

	r.on(RoomEvent.ParticipantPermissionsChanged, (_before, participant: Participant) => {
		if (!participant.isLocal || r !== room) return;
		readRights(r);
		applyMic();
		void publishFileSound().catch(() => {});
		// Being deafened ended what we had asked for.
		if (!getVoiceState().rights.deafened) r.remoteParticipants.forEach(take);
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
		if (isStreamTrack(publication)) return;
		const source: VideoSource = publication.source === Track.Source.ScreenShare ? 'screen' : 'camera';
		dispatchRemoteVideo(participant.identity, source, null);
	});

	r.on(RoomEvent.TrackUnmuted, (publication: TrackPublication, participant: Participant) => {
		if (publication.kind !== Track.Kind.Video) return;
		if (participant.isLocal) {
			dispatchLocalVideo();
			return;
		}
		if (isStreamTrack(publication)) return;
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
