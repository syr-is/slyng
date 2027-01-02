/** How long controls stay after the last touch, in milliseconds. */
const STAY = 4000;
const CONTROLS = 'button, a, input, select, [aria-label=Playback], [aria-label=Rewind]';

/**
 * For controls on top of a picture where there is no mouse to hover with. A tap
 * puts `data-awake` on the element, and the next one or some time takes it away.
 * It goes by clicks, so that the tap that shows a button never presses it too.
 */
export function awake(el: HTMLElement) {
	let timer: ReturnType<typeof setTimeout> | undefined;
	let held = false;

	function sleep() {
		clearTimeout(timer);
		delete el.dataset.awake;
	}
	function wake() {
		clearTimeout(timer);
		el.dataset.awake = '';
		timer = setTimeout(() => {
			// Not under a finger, or while a menu of it is open.
			if (held || el.querySelector('[data-state=open]')) wake();
			else sleep();
		}, STAY);
	}
	const isAwake = () => el.dataset.awake !== undefined;

	function click(event: Event) {
		const onControl = event.target instanceof Element && event.target.closest(CONTROLS);
		if (isAwake() && !onControl) sleep();
		else wake();
	}
	function down() {
		held = true;
	}
	function up() {
		held = false;
		if (isAwake()) wake();
	}

	// Seen once, people know that they are there.
	wake();
	// On the way down, as the bars keep clicks to themselves.
	el.addEventListener('click', click, true);
	el.addEventListener('pointerdown', down, true);
	window.addEventListener('pointerup', up);
	window.addEventListener('pointercancel', up);
	return () => {
		clearTimeout(timer);
		el.removeEventListener('click', click, true);
		el.removeEventListener('pointerdown', down, true);
		window.removeEventListener('pointerup', up);
		window.removeEventListener('pointercancel', up);
	};
}
