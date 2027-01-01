import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { GrantsModule } from '../grants/grants.module';
import { IdpModule } from '../idp/idp.module';
import { ClaimsService } from './claims.service';
import { LogoutService } from './logout.service';
import { OAuthController } from './oauth.controller';
import { SignInController, WebsiteController } from './sign-in.controller';
import { SignInService } from './sign-in.service';
import { WebsiteService } from './website.service';

/** Sign in with Slyng: an OpenID Connect provider for the websites of bots. */
@Module({
	imports: [AuthModule, IdpModule, GrantsModule],
	controllers: [OAuthController, SignInController, WebsiteController],
	providers: [SignInService, WebsiteService, ClaimsService, LogoutService],
	exports: [WebsiteService]
})
export class SignInModule {}
