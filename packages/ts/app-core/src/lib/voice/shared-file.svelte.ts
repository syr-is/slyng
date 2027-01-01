/** Plays a video file from this computer into the call, as other apps show a shared screen. */

import { shareStream, type ShareQuality } from './livekit-engine';

type Capturing = HTMLVideoElement & { captureStream(): MediaStream };

/** Safari and Firefox can't, or only under another name and without the sound. */
export const canShareFiles = (): boolean =>
	typeof document !== 'undefined' && 'captureStream' in document.createElement('video');

export class SharedFile {
	paused = $state(false);
	/** In seconds. */
	position = $state(0);
	duration = $state(0);

	constructor(
		readonly name: string,
		private readonly video: HTMLVideoElement
	) {
		video.onplay = video.onpause = () => (this.paused = video.paused);
		video.ontimeupdate = () => (this.position = video.currentTime);
		// It plays already, so this is known.
		this.duration = Number.isFinite(video.duration) ? video.duration : 0;
	}

	toggle(): void {
		if (this.video.paused) void this.video.play();
		else this.video.pause();
	}

	seek(position: number): void {
		this.video.currentTime = this.position = position;
	}
}

let current = $state.raw<SharedFile | null>(null);
export const getSharedFile = (): SharedFile | null => current;

/** At its end it stays on the last picture, so that it can be played again. */
export async function shareFile(file: File, quality: ShareQuality): Promise<void> {
	const video = document.createElement('video') as Capturing;
	video.playsInline = true;
	video.src = URL.createObjectURL(file);
	const close = () => {
		current = null;
		video.pause();
		URL.revokeObjectURL(video.src);
		video.removeAttribute('src');
		video.load();
	};
	try {
		// It has no tracks before this.
		await video.play();
		if (!video.videoWidth) throw new Error('There is no picture in this file');
		await shareStream(video.captureStream(), quality, close);
		current = new SharedFile(file.name, video);
	} catch (error) {
		close();
		throw error;
	}
}
