/**
 * Reports to a server's moderators: what is being reported right now (drives
 * the dialog, which has to outlive the menu it was opened from) and how many
 * are waiting for a moderator.
 */
import {
	WsOp,
	type Report,
	type ReportClose,
	type ReportCreate,
	type ReportStatus
} from '@slyng/types';
import { idpJson } from '../idp-fetch.js';
import { getPerms } from './perms.svelte';
import { getServerState } from './servers.svelte';
import { onWsEvent } from './ws.svelte';

export type ReportTarget =
	| { kind: 'message'; channelId: string; messageId: string }
	| { kind: 'member'; serverId: string; userId: string };

let target = $state<ReportTarget | null>(null);
let waiting = $state<{ serverId: string; count: number } | null>(null);
let revision = $state(0);

export function getReports() {
	return {
		get target() {
			return target;
		},
		/** Open reports on the active server; 0 for anyone who can't read them. */
		get waiting() {
			return waiting && waiting.serverId === getServerState().activeServerId ? waiting.count : 0;
		},
		/** Changes whenever the active server's reports do. */
		get revision() {
			return revision;
		}
	};
}

export function openReport(next: ReportTarget) {
	target = next;
}

export function closeReport() {
	target = null;
}

export function sendReport(t: ReportTarget, body: ReportCreate) {
	const path =
		t.kind === 'message'
			? `/channels/${encodeURIComponent(t.channelId)}/messages/${encodeURIComponent(t.messageId)}/report`
			: `/servers/${encodeURIComponent(t.serverId)}/members/${encodeURIComponent(t.userId)}/report`;
	return idpJson(path, { method: 'POST', body: JSON.stringify(body) });
}

export function listReports(
	serverId: string,
	params: {
		limit: number;
		offset: number;
		order?: string;
		q?: string;
		status?: ReportStatus;
	}
): Promise<{ items: Report[]; total: number }> {
	const query = new URLSearchParams();
	for (const [key, value] of Object.entries(params)) if (value) query.set(key, String(value));
	return idpJson(`/servers/${encodeURIComponent(serverId)}/reports?${query}`);
}

export function markReport(serverId: string, reportId: string, body: ReportClose) {
	return idpJson(
		`/servers/${encodeURIComponent(serverId)}/reports/${encodeURIComponent(reportId)}`,
		{ method: 'PATCH', body: JSON.stringify(body) }
	);
}

export async function refreshWaitingReports(serverId: string): Promise<void> {
	if (!getPerms().canManageMessages) {
		waiting = null;
		return;
	}
	try {
		const { total } = await listReports(serverId, {
			limit: 1,
			offset: 0,
			status: 'open'
		});
		waiting = { serverId, count: total };
	} catch {
		// Only a badge: the list itself shows an error if it can't load.
	}
}

onWsEvent(WsOp.REPORT_UPDATE, (data) => {
	const { server_id } = data as { server_id?: string };
	if (!server_id || server_id !== getServerState().activeServerId) return;
	revision++;
	void refreshWaitingReports(server_id);
});
