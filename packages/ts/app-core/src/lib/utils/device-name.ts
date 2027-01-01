/** What people see in their list of devices, such as `Chrome on Mac`. */
export function deviceName(): string {
	const ua = navigator.userAgent;
	const system = /iPhone|iPad/.test(ua)
		? 'iPhone or iPad'
		: /Android/.test(ua)
			? 'Android'
			: /Mac/.test(ua)
				? 'Mac'
				: /Windows/.test(ua)
					? 'Windows'
					: 'Linux';
	const app =
		'__TAURI_INTERNALS__' in window
			? 'Slyng app'
			: /Edg\//.test(ua)
				? 'Edge'
				: /Firefox\//.test(ua)
					? 'Firefox'
					: /Chrome\//.test(ua)
						? 'Chrome'
						: /Safari\//.test(ua)
							? 'Safari'
							: 'Browser';
	return `${app} on ${system}`;
}
