/**
 * Writes `static/openapi.json` from the API's code, without a database or
 * settings. Build the API first. With --check it only compares.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../api/package.json', import.meta.url));
const { NestFactory } = require('@nestjs/core');
const { AppModule } = require('./dist/app.module.js');
const { openApiDocument, setApiPrefix } = require('./dist/openapi.js');
const { version } = require('../../../package.json');

// Preview: Nest reads the controllers without starting anything.
const app = await NestFactory.create(AppModule, {
	preview: true,
	abortOnError: false,
	logger: ['error']
});
setApiPrefix(app);
const document = openApiDocument(app);
document.info.version = version;

const file = new URL('static/openapi.json', import.meta.url);
const made = `${JSON.stringify(document, null, '\t')}\n`;
if (!process.argv.includes('--check')) {
	writeFileSync(file, made);
	console.log(`${Object.keys(document.paths).length} paths written`);
} else if (readFileSync(file, 'utf8') !== made) {
	console.error('static/openapi.json is out of date. Run: pnpm --filter @slyng/docs openapi');
	process.exit(1);
}
process.exit(0);
