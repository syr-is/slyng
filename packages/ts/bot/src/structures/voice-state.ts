import type { Client } from '../client';
import type * as wire from '../wire';
import { Structure } from './base';
import type { TextChannel } from './channel';
import type { Server } from './server';
import type { User } from './user';

/** Someone in a call. Each change is a new one. */
export class VoiceState extends Structure {
	readonly userId: string;
	/** Null once they left. */
	readonly channelId: string | null;
	readonly serverId: string | null;
	readonly selfMute: boolean;
	readonly selfDeaf: boolean;
	/** By a moderator. */
	readonly serverMute: boolean;
	readonly serverDeaf: boolean;
	readonly hasCamera: boolean;
	readonly hasScreen: boolean;

	/** @internal */
	constructor(client: Client, data: wire.VoiceState) {
		super(client);
		this.userId = data.userId;
		this.channelId = data.channelId || null;
		this.serverId = data.serverId || null;
		this.selfMute = data.selfMute;
		this.selfDeaf = data.selfDeaf;
		this.serverMute = data.serverMute;
		this.serverDeaf = data.serverDeaf;
		this.hasCamera = data.hasCamera;
		this.hasScreen = data.hasScreen;
	}

	get user(): User {
		return this.client._user(this.userId);
	}
	get channel(): TextChannel | null {
		return this.channelId ? this.client._channelById(this.channelId) : null;
	}
	get server(): Server | null {
		return (this.serverId && this.client.servers.cache.get(this.serverId)) || null;
	}
}
