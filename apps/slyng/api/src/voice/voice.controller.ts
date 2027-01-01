import { Controller, Get, Post, Param, Body, Req, HttpException } from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { VoiceService } from './voice.service';
import { LiveKitService } from './livekit.service';
import { AllowBots, SkipServerAccess } from '../auth/server-access.decorator';
import { VoiceTokenDto } from '../dto';
import { MissingPermission } from '../auth/missing-permission';
import { MemberAccessService } from '../auth/member-access.service';
import type { AuthedRequest } from '../auth/authed-request';

/** An uncompressed P-256 point in base64url. */
const CALL_KEY = /^B[A-Za-z0-9_-]{86}$/;
/** SHA-256 in base64url. */
const HASH = /^[A-Za-z0-9_-]{43}$/;

@ApiTags('voice')
@Controller()
export class VoiceController {
	constructor(
		private readonly voiceService: VoiceService,
		private readonly livekit: LiveKitService,
		private readonly access: MemberAccessService
	) {}

	@Get('servers/:serverId/voice-states')
	@ApiOperation({ summary: 'Voice state snapshot for a server' })
	async serverVoiceStates(@Param('serverId') serverId: string, @Req() req: AuthedRequest) {
		if (!req.user?.id) throw new HttpException('Unauthorized', 401);
		return this.voiceService.getByServer(serverId);
	}

	@Get('users/@me/voice-states')
	@SkipServerAccess()
	@ApiOperation({ summary: 'Calls going on in your direct and group messages' })
	async directVoiceStates(@Req() req: AuthedRequest) {
		if (!req.user?.id) throw new HttpException('Unauthorized', 401);
		return this.voiceService.getByChannels(await this.access.conversationsOf(req.user.id));
	}

	@Post('voice/token')
	@SkipServerAccess()
	@AllowBots()
	@ApiOperation({ summary: 'Get a LiveKit room token for a voice channel' })
	async getToken(@Body() body: VoiceTokenDto, @Req() req: AuthedRequest) {
		const userId = req.user?.id;
		if (!userId) throw new HttpException('Unauthorized', 401);

		// The channel arrives in the body, where the route guards can't see it.
		const rights = await this.access.callRights(userId, body.channel_id);
		if (!rights) throw await this.refusal(userId, body.channel_id);

		// Anyone still on a version without encryption gets this, not a call
		// where nobody can hear them.
		if (!CALL_KEY.test(body.public_key)) throw new HttpException('Invalid call key', 400);
		// One person without the second key, and all of the call could be opened
		// later by whoever recorded it.
		if (!HASH.test(body.pq_key_hash ?? '')) {
			throw new HttpException('Update Slyng to join calls. In a browser, reload the page.', 400);
		}

		if (req.user?.bot) await this.voiceService.admitBot(userId, body.channel_id);
		const roomName = this.livekit.roomNameForChannel(body.channel_id);
		const metadata = JSON.stringify({
			did: userId,
			public_key: body.public_key,
			pq_key_hash: body.pq_key_hash
		});
		const token = await this.livekit.generateToken(userId, roomName, rights, metadata);

		return {
			token,
			url: this.livekit.getUrl()
		};
	}

	/** Names the permission only to someone who can see the channel. */
	private async refusal(userId: string, channelId: string): Promise<HttpException> {
		const message = 'You cannot join this call';
		const inServer = !!(await this.access.resolveServerId(channelId));
		const visible = (await this.access.canReadChannels(userId, [channelId])).has(channelId);
		return inServer && visible
			? new MissingPermission('CONNECT', message)
			: new HttpException(message, 403);
	}
}
