import { Injectable, CanActivate, ExecutionContext, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { BOT_TOKEN_PREFIX } from '@slyng/types';
import { ActingGate } from './acting-gate';
import { AuthService } from './auth.service';
import { IS_PUBLIC_KEY } from './public.decorator';
import type { AuthedRequest } from './authed-request';

@Injectable()
export class AuthGuard implements CanActivate {
	private readonly logger = new Logger(AuthGuard.name);

	constructor(
		private readonly authService: AuthService,
		private readonly reflector: Reflector,
		private readonly acting: ActingGate
	) {}

	async canActivate(context: ExecutionContext): Promise<boolean> {
		const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
			context.getHandler(),
			context.getClass()
		]);
		if (isPublic) return true;

		const request = context.switchToHttp().getRequest<AuthedRequest>();

		// Accept the session via either the slyng_session cookie (web) or
		// `Authorization: Bearer <session>` (native / WASM client). Same
		// session row in the DB; same trust level.
		const cookieSession = request.cookies?.slyng_session as string | undefined;
		const auth = request.headers['authorization'];
		const bearerSession =
			typeof auth === 'string' && /^Bearer\s+/i.test(auth)
				? auth.replace(/^Bearer\s+/i, '').trim()
				: undefined;
		const sessionId = cookieSession || bearerSession;

		if (auth?.startsWith(BOT_TOKEN_PREFIX)) {
			const bot = await this.authService.findBot(auth);
			if (!bot) return false;
			const action = request.headers['syr-action'];
			request.user =
				action === undefined
					? { id: bot.did, did: bot.did, bot: true, token_id: bot.token_id }
					: await this.acting.admit(context, bot.did, String(action));
			return true;
		}

		if (!sessionId) return false;

		try {
			const session = await this.authService.getSession(sessionId);
			if (!session) return false;

			const tokenExpiry = new Date(session.token_expires_at);
			if (tokenExpiry < new Date()) return false;

			request.user = {
				id: session.did,
				did: session.did,
				session_id: sessionId,
				delegate_public_key: session.delegate_public_key,
				platform_token: session.platform_token,
				syr_instance_url: session.syr_instance_url
			};

			return true;
		} catch (err) {
			this.logger.debug(`Auth failed: ${err instanceof Error ? err.message : err}`);
			return false;
		}
	}
}
