import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { cleanupOpenApiDoc } from 'nestjs-zod';

/** Everything is under `/api`, except what other sites look for at the root. */
export function setApiPrefix(app: INestApplication) {
	app.setGlobalPrefix('api', {
		exclude: [
			'.well-known/syr',
			'.well-known/syr/:did',
			'.well-known/did/:did',
			'.well-known/did.json',
			'.well-known/openid-configuration',
			'oauth/authorize',
			'oauth/token',
			'oauth/userinfo',
			'oauth/revoke',
			'oauth/jwks.json'
		]
	});
}

/** Describes the HTTP API, for `/reference` and for docs.slyng.gg. */
export function openApiDocument(app: INestApplication) {
	const config = new DocumentBuilder()
		.setTitle('Slyng HTTP API')
		.setDescription('The API behind the Slyng app. Bots should use the bot API instead.')
		.addTag('servers')
		.addTag('channels')
		.addTag('messages')
		.addTag('invites')
		.addTag('auth')
		.build();
	return cleanupOpenApiDoc(
		SwaggerModule.createDocument(app, config, { ignoreGlobalPrefix: false })
	);
}
