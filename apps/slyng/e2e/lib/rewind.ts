import type { Page } from '@playwright/test';

/** Lets `watchClock` hear what the page plays without an element. Before it loads. */
export function tapSound(page: Page) {
	return page.addInitScript(() => {
		const connect = AudioNode.prototype.connect as (...to: unknown[]) => AudioNode;
		AudioNode.prototype.connect = function (this: AudioNode, ...to: unknown[]) {
			if (to[0] instanceof AudioDestinationNode) {
				const analyser = this.context.createAnalyser();
				connect.call(this, analyser);
				Object.assign(window, { rewoundSound: analyser });
			}
			return connect.apply(this, to);
		} as typeof AudioNode.prototype.connect;
	});
}

export interface Clock {
	/** The seconds that the picture shows, and the live one underneath. */
	picture: number | null;
	live: number | null;
	/** The last four bits of the seconds that the sound says. */
	sound: number | null;
	/** How many milliseconds the sound is later than the picture, the middle of several. */
	delay: number;
	/** How often the picture changed in a second. */
	rate: number;
	/** Of the longest time without a new picture, in milliseconds. */
	longest: number;
	width: number;
}

/** What a viewer of the bot's CLOCK sees and hears, `rewound` or live. */
export function watchClock(page: Page, rewound: boolean, ms = 6000): Promise<Clock> {
	return page.evaluate(
		async ([rewound, ms]) => {
			const video = [...document.querySelectorAll('video')]
				.filter((el) => !el.muted && el.videoWidth)
				.sort((a, b) => b.videoWidth - a.videoWidth)[0];
			const shown = document.querySelector<HTMLCanvasElement>('[data-testid=rewound]');
			const small = Object.assign(document.createElement('canvas'), { width: 256, height: 144 });
			const context = small.getContext('2d', { willReadFrequently: true })!;
			let print = 0;
			const read = (from: HTMLVideoElement | HTMLCanvasElement | null) => {
				if (!from) return null;
				context.drawImage(from, 0, 0, 256, 144);
				const { data } = context.getImageData(0, 70, 256, 1);
				const corner = context.getImageData(0, 0, 256, 50).data;
				print = corner.reduce((sum, value, i) => (sum * 31 + value * (i % 7)) % 1e9, 0);
				let seconds = 0;
				for (let i = 0; i < 9; i++) if (data[4 * (30 + 24 * i)] > 128) seconds += 2 ** i;
				return seconds;
			};
			let analyser = (window as unknown as { rewoundSound: AnalyserNode }).rewoundSound;
			let own: AudioContext | undefined;
			if (!rewound) {
				own = new AudioContext();
				await own.resume();
				analyser = own.createAnalyser();
				for (const el of document.querySelectorAll('audio')) {
					if (!el.srcObject || el.muted) continue;
					own.createMediaStreamSource(el.srcObject as MediaStream).connect(analyser);
				}
			}
			analyser.fftSize = 2048;
			analyser.smoothingTimeConstant = 0;
			const levels = new Float32Array(analyser.frequencyBinCount);
			const hear = () => {
				analyser.getFloatFrequencyData(levels);
				const top = levels.indexOf(Math.max(...levels));
				if (levels[top] < -50) return null;
				const hz = (top * analyser.context.sampleRate) / analyser.fftSize;
				return Math.round((hz - 600) / 200);
			};

			const changes = { picture: new Map<number, number>(), sound: new Map<number, number>() };
			const begin = performance.now();
			let [picture, sound] = [read(rewound ? shown : video), hear()];
			let [prints, last, changed, longest] = [0, print, begin, 0];
			while (performance.now() - begin < ms) {
				await new Promise((done) => setTimeout(done, 5));
				const now = performance.now();
				const [seen, heard] = [read(rewound ? shown : video), hear()];
				if (seen !== null && seen !== picture) changes.picture.set((picture = seen) % 16, now);
				if (heard !== null && heard !== sound) {
					sound = heard;
					// A voice in between can hide the tone for a moment.
					if (!changes.sound.has(sound)) changes.sound.set(sound, now);
				}
				if (print === last) continue;
				[last, prints, longest] = [print, prints + 1, Math.max(longest, now - changed)];
				changed = now;
			}
			const delays = [...changes.picture]
				.flatMap(([second, at]) =>
					changes.sound.has(second) ? changes.sound.get(second)! - at : []
				)
				.sort((a, b) => a - b);
			const result = {
				picture,
				sound,
				live: read(video ?? null),
				delay: delays.length < 3 ? NaN : delays[delays.length >> 1],
				rate: (prints / ms) * 1000,
				longest,
				width: rewound ? (shown?.width ?? 0) : (video?.videoWidth ?? 0)
			};
			await own?.close();
			return result;
		},
		[rewound, ms] as const
	);
}
