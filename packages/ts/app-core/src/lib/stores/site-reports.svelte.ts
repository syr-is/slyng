/** Reports of posts and listed servers to the admins of the site. */
import {
	WsOp,
	type ReportClose,
	type ReportStatus,
	type SiteReport,
	type SiteReportCreate
} from '@slyng/types';
import { idpJson } from '../idp-fetch';
import { onWsEvent } from './ws.svelte';

let revision = $state(0);

export function getSiteReports() {
	return {
		/** Changes whenever the reports do. Only admins hear of new ones. */
		get revision() {
			return revision;
		}
	};
}

export const sendSiteReport = (body: SiteReportCreate) =>
	idpJson('/site-reports', { method: 'POST', body: JSON.stringify(body) });

export function listSiteReports(params: {
	limit: number;
	offset: number;
	order?: string;
	q?: string;
	status?: ReportStatus;
}): Promise<{ items: SiteReport[]; total: number }> {
	const query = new URLSearchParams();
	for (const [key, value] of Object.entries(params)) if (value) query.set(key, String(value));
	return idpJson(`/site-reports?${query}`);
}

export const closeSiteReport = (id: string, status: ReportClose['status']) =>
	idpJson(`/site-reports/${encodeURIComponent(id)}`, {
		method: 'PATCH',
		body: JSON.stringify({ status })
	});

onWsEvent(WsOp.SITE_REPORT_UPDATE, () => void revision++);
onWsEvent(WsOp.FEED_UPDATE, () => void revision++);
