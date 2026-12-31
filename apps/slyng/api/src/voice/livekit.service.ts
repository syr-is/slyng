import { describeError } from '../common/describe-error';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
	AccessToken,
	RoomServiceClient,
	TrackSource,
	type ParticipantInfo
} from 'livekit-server-sdk';
import type { CallRights } from '../auth/member-access.service';

const ROOM = 'voice:';

/**
 * What LiveKit lets someone do. Whoever is muted by a moderator can still show
 * a picture. Everyone can send data, because that is how call keys travel.
 */
function permissionsFor({ speak, muted, deafened }: CallRights) {
	return {
		canPublish: speak,
		canPublishSources: speak && muted ? [TrackSource.CAMERA, TrackSource.SCREEN_SHARE] : [],
		canSubscribe: !deafened,
		canPublishData: true
	};
}

@Injectable()
export class LiveKitService {
	private readonly logger = new Logger(LiveKitService.name);
	private readonly apiKey: string;
	private readonly apiSecret: string;
	private readonly url: string;
	private readonly publicUrl: string;
	private readonly rooms: RoomServiceClient;

	constructor(private readonly config: ConfigService) {
		this.apiKey = this.config.get('LIVEKIT_API_KEY', 'devkey');
		this.apiSecret = this.config.get('LIVEKIT_API_SECRET', 'devsecret');
		this.url = this.config.get('LIVEKIT_URL', 'ws://localhost:7880');
		this.publicUrl = this.config.get('LIVEKIT_PUBLIC_URL', this.url);
		this.rooms = new RoomServiceClient(
			this.url.replace(/^ws/, 'http'),
			this.apiKey,
			this.apiSecret
		);
	}

	/** Public URL returned to clients (wss:// in production) */
	getUrl(): string {
		return this.publicUrl;
	}

	async generateToken(
		userId: string,
		roomName: string,
		rights: CallRights,
		metadata?: string
	): Promise<string> {
		const at = new AccessToken(this.apiKey, this.apiSecret, {
			identity: userId,
			metadata,
			// Only read when connecting: LiveKit renews it for people already
			// in the room. Short, so removing someone can't be undone with a
			// token they were given earlier.
			ttl: '1m'
		});
		at.addGrant({ room: roomName, roomJoin: true, ...permissionsFor(rights) });
		return await at.toJwt();
	}

	/** Disconnect one person from a call. Not being in it any more is fine. */
	async removeParticipant(channelId: string, userId: string): Promise<void> {
		try {
			await this.rooms.removeParticipant(this.roomNameForChannel(channelId), userId);
		} catch (err) {
			this.logger.warn(
				`Could not remove a participant from ${channelId}: ${err instanceof Error ? err.message : String(err)}`
			);
		}
	}

	/** For someone who is in the call already. LiveKit ends what they may no longer send or get. */
	async setRights(channelId: string, userId: string, rights: CallRights): Promise<void> {
		try {
			await this.rooms.updateParticipant(this.roomNameForChannel(channelId), userId, {
				permission: permissionsFor(rights)
			});
		} catch (err) {
			this.logger.warn(`Could not change what someone may do in a call: ${describeError(err)}`);
		}
	}

	/** Whether LiveKit already treats them this way. */
	hasRights({ permission }: ParticipantInfo, rights: CallRights): boolean {
		const wanted = permissionsFor(rights);
		return (
			!!permission &&
			permission.canPublish === wanted.canPublish &&
			permission.canSubscribe === wanted.canSubscribe &&
			[...permission.canPublishSources].sort().join() ===
				[...wanted.canPublishSources].sort().join()
		);
	}

	/** Who is in each of these calls, or in any at all, whether they told us or not. */
	async peopleIn(channelIds?: string[]): Promise<Map<string, ParticipantInfo[]>> {
		const found = new Map<string, ParticipantInfo[]>();
		if (channelIds && !channelIds.length) return found;
		try {
			const rooms = await this.rooms.listRooms(
				channelIds?.map((id) => this.roomNameForChannel(id))
			);
			for (const { name } of rooms) {
				if (!name.startsWith(ROOM)) continue;
				found.set(name.slice(ROOM.length), await this.rooms.listParticipants(name));
			}
		} catch (err) {
			this.logger.warn(`Could not check who is in a call: ${describeError(err)}`);
		}
		return found;
	}

	/** Out of whichever of these calls they are in, or all of them. */
	async removeFromCalls(userId: string, channelIds?: string[]): Promise<void> {
		for (const [channelId, people] of await this.peopleIn(channelIds)) {
			if (people.some((p) => p.identity === userId))
				await this.removeParticipant(channelId, userId);
		}
	}

	roomNameForChannel(channelId: string): string {
		return ROOM + channelId;
	}
}
