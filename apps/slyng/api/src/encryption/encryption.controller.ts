import {
	Body,
	Controller,
	Delete,
	Get,
	HttpException,
	Param,
	Post,
	Query,
	Req
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthedRequest } from '../auth/authed-request';
import { RequirePermission } from '../auth/require-permission.decorator';
import { SkipServerAccess } from '../auth/server-access.decorator';
import {
	DeviceApproveDto,
	DeviceRemoveDto,
	DeviceRequestDto,
	DeviceStartDto,
	EpochCreateDto
} from '../dto';
import { EncryptionService } from './encryption.service';

function didOf(req: AuthedRequest): string {
	if (!req.user?.did) throw new HttpException('Not authenticated', 401);
	return req.user.did;
}

/** The signed-in person's own devices. */
@ApiTags('encryption')
@Controller('encryption/devices')
@SkipServerAccess()
export class DeviceController {
	constructor(private readonly encryption: EncryptionService) {}

	@Get()
	@ApiOperation({ summary: 'Your devices for encrypted messages, and those waiting' })
	list(@Req() req: AuthedRequest, @Query('device') device?: string) {
		return this.encryption.devices(didOf(req), device);
	}

	@Get('keys')
	@ApiOperation({ summary: 'Every conversation key one of your devices was given' })
	keys(@Req() req: AuthedRequest, @Query('device') device: string) {
		return this.encryption.heldKeys(didOf(req), device);
	}

	@Post()
	@ApiOperation({
		summary: 'Register your first device, start over with this one, or take over from an older log'
	})
	async start(@Req() req: AuthedRequest, @Body() body: DeviceStartDto) {
		await this.encryption.start(didOf(req), body);
		return { success: true };
	}

	@Post('requests')
	@ApiOperation({ summary: 'Ask your other devices to approve this one' })
	async ask(@Req() req: AuthedRequest, @Body() body: DeviceRequestDto) {
		await this.encryption.ask(didOf(req), body);
		return { success: true };
	}

	@Delete('requests/:requestId')
	@ApiOperation({ summary: 'Refuse a waiting device' })
	async refuse(@Req() req: AuthedRequest, @Param('requestId') requestId: string) {
		await this.encryption.refuse(didOf(req), requestId);
		return { success: true };
	}

	@Post('approve')
	@ApiOperation({ summary: 'Approve a waiting device, signed by one you already have' })
	async approve(@Req() req: AuthedRequest, @Body() body: DeviceApproveDto) {
		await this.encryption.approve(didOf(req), body);
		return { success: true };
	}

	@Post('remove')
	@ApiOperation({ summary: 'Remove a device, signed by one you keep' })
	async remove(@Req() req: AuthedRequest, @Body() body: DeviceRemoveDto) {
		await this.encryption.remove(didOf(req), body.entry);
		return { success: true };
	}
}

@ApiTags('encryption')
@Controller('channels/:channelId/encryption')
export class ConversationEncryptionController {
	constructor(private readonly encryption: EncryptionService) {}

	@Get()
	@RequirePermission('READ_MESSAGES')
	@ApiOperation({ summary: 'Devices and sealed keys of a direct message' })
	find(
		@Param('channelId') channelId: string,
		@Req() req: AuthedRequest,
		@Query('device') device?: string
	) {
		return this.encryption.conversation(channelId, didOf(req), device);
	}

	@Post()
	@RequirePermission('SEND_MESSAGES')
	@ApiOperation({ summary: 'Start a new key. The first turns encryption on for good' })
	async start(
		@Param('channelId') channelId: string,
		@Req() req: AuthedRequest,
		@Body() body: EpochCreateDto
	) {
		await this.encryption.startEpoch(channelId, didOf(req), body);
		return { success: true };
	}
}
