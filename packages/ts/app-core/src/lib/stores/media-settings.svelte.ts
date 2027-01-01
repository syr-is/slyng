/**
 * Per-browser A/V preferences persisted to localStorage. Device IDs are
 * browser-scoped (different uuids on different machines/browsers), so
 * syncing through the backend would be misleading. Stored separately from
 * session/auth state because these survive logout too.
 */

const KEY_MIC = 'slyng:mic_device_id';
const KEY_CAMERA = 'slyng:camera_device_id';
const KEY_SPEAKER = 'slyng:speaker_device_id';
const KEY_ECHO = 'slyng:echo_cancellation';
const KEY_NOISE = 'slyng:noise_suppression';
const KEY_AGC = 'slyng:auto_gain_control';
const KEY_REWIND = 'slyng:rewind_minutes';
const KEY_PTT = 'slyng:push_to_talk';
const KEY_PTT_KEY = 'slyng:push_to_talk_key';
const KEY_PTT_DELAY = 'slyng:push_to_talk_release_ms';

function readString(key: string): string | undefined {
	if (typeof localStorage === 'undefined') return undefined;
	const v = localStorage.getItem(key);
	return v == null || v === '' ? undefined : v;
}

function writeString(key: string, value: string | undefined) {
	if (typeof localStorage === 'undefined') return;
	if (value == null) localStorage.removeItem(key);
	else localStorage.setItem(key, value);
}

function readBool(key: string, fallback: boolean): boolean {
	if (typeof localStorage === 'undefined') return fallback;
	const v = localStorage.getItem(key);
	if (v == null) return fallback;
	return v === 'true';
}

function writeBool(key: string, value: boolean) {
	if (typeof localStorage === 'undefined') return;
	localStorage.setItem(key, value ? 'true' : 'false');
}

let micDeviceId = $state<string | undefined>(readString(KEY_MIC));
let cameraDeviceId = $state<string | undefined>(readString(KEY_CAMERA));
let speakerDeviceId = $state<string | undefined>(readString(KEY_SPEAKER));
let echoCancellation = $state<boolean>(readBool(KEY_ECHO, true));
let noiseSuppression = $state<boolean>(readBool(KEY_NOISE, true));
let autoGainControl = $state<boolean>(readBool(KEY_AGC, true));

/** What can be chosen. 0 is off. */
export const REWIND_MINUTES = [0, 2, 5, 10];
const savedRewind = Number(readString(KEY_REWIND) ?? 5);
let rewindMinutes = $state<number>(REWIND_MINUTES.includes(savedRewind) ? savedRewind : 5);

let pushToTalk = $state<boolean>(readBool(KEY_PTT, false));
/** See `voice/talk-key`. It names a place on the keyboard, not a letter. */
let pushToTalkKey = $state<string>(readString(KEY_PTT_KEY) ?? 'Backquote');
let pushToTalkReleaseMs = $state<number>(Number(readString(KEY_PTT_DELAY) ?? 200) || 0);

export function getMediaSettings() {
	return {
		/** How much of a live stream is kept to go back to. */
		get rewindMinutes() { return rewindMinutes; },
		get pushToTalk() { return pushToTalk; },
		get pushToTalkKey() { return pushToTalkKey; },
		get pushToTalkReleaseMs() { return pushToTalkReleaseMs; },
		get micDeviceId() { return micDeviceId; },
		get cameraDeviceId() { return cameraDeviceId; },
		get speakerDeviceId() { return speakerDeviceId; },
		get echoCancellation() { return echoCancellation; },
		get noiseSuppression() { return noiseSuppression; },
		get autoGainControl() { return autoGainControl; },
	};
}

export function setMicDeviceId(id: string | undefined) {
	micDeviceId = id;
	writeString(KEY_MIC, id);
}

export function setCameraDeviceId(id: string | undefined) {
	cameraDeviceId = id;
	writeString(KEY_CAMERA, id);
}

export function setSpeakerDeviceId(id: string | undefined) {
	speakerDeviceId = id;
	writeString(KEY_SPEAKER, id);
}

export function setEchoCancellation(v: boolean) {
	echoCancellation = v;
	writeBool(KEY_ECHO, v);
}

export function setNoiseSuppression(v: boolean) {
	noiseSuppression = v;
	writeBool(KEY_NOISE, v);
}

export function setAutoGainControl(v: boolean) {
	autoGainControl = v;
	writeBool(KEY_AGC, v);
}

export function setRewindMinutes(minutes: number) {
	rewindMinutes = minutes;
	writeString(KEY_REWIND, String(minutes));
}

export function setPushToTalk(v: boolean) {
	pushToTalk = v;
	writeBool(KEY_PTT, v);
}

export function setPushToTalkKey(code: string) {
	pushToTalkKey = code;
	writeString(KEY_PTT_KEY, code);
}

export function setPushToTalkReleaseMs(ms: number) {
	pushToTalkReleaseMs = ms;
	writeString(KEY_PTT_DELAY, String(ms));
}

/**
 * Build the audio constraints object used by `getUserMedia`, merging the
 * current preferred mic ID with the processing toggles.
 */
export function audioConstraints(): MediaTrackConstraints {
	return {
		deviceId: micDeviceId ? { exact: micDeviceId } : undefined,
		echoCancellation,
		noiseSuppression,
		autoGainControl
	};
}

export function videoConstraints(): MediaTrackConstraints {
	return {
		deviceId: cameraDeviceId ? { exact: cameraDeviceId } : undefined
	};
}
