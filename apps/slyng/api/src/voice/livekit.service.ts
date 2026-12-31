import { describeError } from '../common/describe-error';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AccessToken, RoomServiceClient } from 'livekit-server-sdk';

@Injectable()
export class LiveKitService {
	private readonly logger = new Logger(LiveKitService.name);
	private readonly apiKey: string;
	private readonly apiSecret: string;
	private readonly url: string;
	private readonly publicUrl: string;

	constructor(private readonly config: ConfigService) {
		this.apiKey = this.config.get('LIVEKIT_API_KEY', 'devkey');
		this.apiSecret = this.config.get('LIVEKIT_API_SECRET', 'devsecret');
		this.url = this.config.get('LIVEKIT_URL', 'ws://localhost:7880');
		this.publicUrl = this.config.get('LIVEKIT_PUBLIC_URL', this.url);
	}

	/** Public URL returned to clients (wss:// in production) */
	getUrl(): string {
		return this.publicUrl;
	}

	async generateToken(userId: string, roomName: string, metadata?: string): Promise<string> {
		const at = new AccessToken(this.apiKey, this.apiSecret, {
			identity: userId,
			metadata,
			// Only read when connecting: LiveKit renews it for people already
			// in the room. Short, so removing someone can't be undone with a
			// token they were given earlier.
			ttl: '10m'
		});
		at.addGrant({
			room: roomName,
			roomJoin: true,
			canPublish: true,
			canSubscribe: true,
			canPublishData: true
		});
		return await at.toJwt();
	}

	/** Disconnect one person from a call. Not being in it any more is fine. */
	async removeParticipant(channelId: string, userId: string): Promise<void> {
		const client = new RoomServiceClient(
			this.url.replace(/^ws/, 'http'),
			this.apiKey,
			this.apiSecret
		);
		try {
			await client.removeParticipant(this.roomNameForChannel(channelId), userId);
		} catch (err) {
			this.logger.warn(
				`Could not remove a participant from ${channelId}: ${err instanceof Error ? err.message : String(err)}`
			);
		}
	}

	/** Out of whichever of these calls they are in, joined properly or not. */
	async removeFromCalls(channelIds: string[], userId: string): Promise<void> {
		if (!channelIds.length) return;
		const byRoom = new Map(channelIds.map((id) => [this.roomNameForChannel(id), id]));
		try {
			const client = new RoomServiceClient(
				this.url.replace(/^ws/, 'http'),
				this.apiKey,
				this.apiSecret
			);
			for (const { name } of await client.listRooms([...byRoom.keys()])) {
				const people = await client.listParticipants(name);
				if (people.some((p) => p.identity === userId)) {
					await this.removeParticipant(byRoom.get(name) as string, userId);
				}
			}
		} catch (err) {
			this.logger.warn(`Could not check who is in a call: ${describeError(err)}`);
		}
	}

	roomNameForChannel(channelId: string): string {
		return `voice:${channelId}`;
	}
}
