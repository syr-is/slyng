import { goto } from '$app/navigation';
import { appPath, isOurs } from '@slyng/app-core/stores/integrations.svelte';
import { askBeforeLeaving } from '@slyng/app-core/stores/leaving.svelte';
import { isTrusted } from '@slyng/app-core/stores/trusted-domains.svelte';
import { originHost } from '@slyng/app-core/utils/proxy';

/** Where a pressed link goes: a page of the app opens in it, and for other sites it asks first. */
export function openLink(e: MouseEvent | KeyboardEvent, href: string): void {
	const page = appPath(href);
	// The browser opens it in a new tab.
	if (page && (e.metaKey || e.ctrlKey || e.shiftKey)) return;
	e.preventDefault();
	if (page) return void goto(page);
	if (isOurs(href) || isTrusted(originHost(href))) {
		window.open(href, '_blank', 'noopener,noreferrer');
		return;
	}
	askBeforeLeaving(href);
}
