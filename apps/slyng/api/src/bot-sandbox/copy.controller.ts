import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
	ApproveProposalSchema,
	CompareBotSchema,
	CopyBotSchema,
	ProposeCopySchema
} from '@slyng/types';
import type { AuthedRequest } from '../auth/authed-request';
import { SkipServerAccess } from '../auth/server-access.decorator';
import { BotRoute } from '../bot-access/bot-route.decorator';
import { dto } from '../dto';
import { CopyService } from './copy.service';
import { personOf } from './sandbox.controller';

class CompareBotDto extends dto(CompareBotSchema) {}
class CopyBotDto extends dto(CopyBotSchema) {}
class ProposeCopyDto extends dto(ProposeCopySchema) {}
class ApproveProposalDto extends dto(ApproveProposalSchema) {}

@ApiTags('bot sandboxes')
@Controller('bots')
@SkipServerAccess()
export class CopyController {
	constructor(private readonly copies: CopyService) {}

	@Get(':did/copy')
	@BotRoute('read')
	@ApiOperation({ summary: 'What copying the settings of another side of the bot would change' })
	compare(@Param('did') did: string, @Query() { from }: CompareBotDto, @Req() req: AuthedRequest) {
		return this.copies.compare(personOf(req), from, did);
	}

	@Post(':did/copy')
	@BotRoute('write')
	@HttpCode(200)
	@ApiOperation({ summary: 'Copy settings here. Never tokens, keys or secrets' })
	async copy(@Param('did') did: string, @Body() body: CopyBotDto, @Req() req: AuthedRequest) {
		await this.copies.copy(personOf(req), did, body);
		return { success: true };
	}

	@Get(':did/proposals')
	@BotRoute('read')
	@ApiOperation({ summary: 'What somebody in the team wants to copy to the live bot' })
	list(@Param('did') did: string) {
		return this.copies.list(did);
	}

	@Post(':did/proposals')
	@BotRoute('propose')
	@ApiOperation({ summary: 'Ask for settings of a sandbox to be copied to the live bot' })
	propose(@Param('did') did: string, @Body() body: ProposeCopyDto, @Req() req: AuthedRequest) {
		return this.copies.propose(personOf(req), did, body);
	}

	@Post(':did/proposals/:proposal/approve')
	@BotRoute('write')
	@HttpCode(200)
	@ApiOperation({ summary: 'Carry a proposal out, as it was shown' })
	async approve(
		@Param('did') did: string,
		@Param('proposal') proposal: string,
		@Body() { fingerprint }: ApproveProposalDto,
		@Req() req: AuthedRequest
	) {
		await this.copies.approve(personOf(req), did, proposal, fingerprint);
		return { success: true };
	}

	@Post(':did/proposals/:proposal/refuse')
	@BotRoute('write')
	@HttpCode(200)
	@ApiOperation({ summary: 'Refuse a proposal' })
	async refuse(
		@Param('did') did: string,
		@Param('proposal') proposal: string,
		@Req() req: AuthedRequest
	) {
		await this.copies.refuse(personOf(req), did, proposal);
		return { success: true };
	}

	@Delete(':did/proposals/:proposal')
	@BotRoute('propose')
	@ApiOperation({ summary: 'Take back a proposal of your own' })
	async withdraw(
		@Param('did') did: string,
		@Param('proposal') proposal: string,
		@Req() req: AuthedRequest
	) {
		await this.copies.withdraw(personOf(req), did, proposal);
		return { success: true };
	}
}
