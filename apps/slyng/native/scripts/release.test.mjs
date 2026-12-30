import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { collect, manifest, releaseConfig, releaseVersion } from './release.mjs';

let dir;
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), 'slyng-release-'))));
afterEach(() => rmSync(dir, { recursive: true }));

function built(...paths) {
	for (const path of paths) {
		mkdirSync(join(dir, 'in', path, '..'), { recursive: true });
		writeFileSync(join(dir, 'in', path), path);
	}
}

test('the tag has to match the version', () => {
	assert.equal(releaseVersion('v1.2.0', '1.2.0'), '1.2.0');
	assert.equal(releaseVersion('1.2.0', '1.2.0'), '1.2.0');
	assert.equal(releaseVersion(undefined, '1.2.0'), '1.2.0');
	assert.throws(() => releaseVersion('v1.2.1', '1.2.0'), /v1\.2\.1.*1\.2\.0/);
	assert.throws(() => releaseVersion('v1.2.0-rc.1', '1.2.0'));
});

test('updates are on only when everything they need is there', () => {
	const all = {
		UPDATER_ENDPOINT: 'https://example.com/latest.json',
		UPDATER_PUBLIC_KEY: 'key',
		CAN_SIGN_UPDATES: 'true'
	};
	assert.deepEqual(releaseConfig(all).plugins.updater.endpoints, [all.UPDATER_ENDPOINT]);
	assert.equal(releaseConfig(all).bundle.createUpdaterArtifacts, true);
	for (const missing of Object.keys(all)) {
		const config = releaseConfig({
			...all,
			[missing]: missing === 'CAN_SIGN_UPDATES' ? 'false' : ''
		});
		assert.deepEqual(config, { build: { beforeBuildCommand: null } });
	}
});

test('files get a name with the version and one without', () => {
	built(
		'appimage/Slyng_1.2.0_amd64.AppImage',
		// Tauri leaves the tools it packs with in the same place.
		'appimage/linuxdeploy-x86_64.AppImage',
		'deb/Slyng_1.2.0_amd64.deb',
		'rpm/Slyng-1.2.0-1.x86_64.rpm'
	);
	collect(join(dir, 'in'), join(dir, 'out'), 'linux', '1.2.0');
	assert.deepEqual(readdirSync(join(dir, 'out')).sort(), [
		'Slyng-1.2.0-linux-x64.AppImage',
		'Slyng-1.2.0-linux-x64.deb',
		'Slyng-1.2.0-linux-x64.rpm',
		'Slyng-linux-x64.AppImage',
		'Slyng-linux-x64.deb',
		'Slyng-linux-x64.rpm'
	]);
	assert.equal(manifest(join(dir, 'out'), 'https://example.com', '1.2.0'), null);
});

test('a Mac release without updates is just the disk image', () => {
	built('macos/Slyng.app/Contents/Info.plist', 'dmg/Slyng_1.2.0_universal.dmg');
	collect(join(dir, 'in'), join(dir, 'out'), 'macos', '1.2.0');
	assert.deepEqual(readdirSync(join(dir, 'out')), ['Slyng-1.2.0-macos.dmg', 'Slyng-macos.dmg']);
});

test('the iPhone app', () => {
	built('arm64/Slyng.ipa');
	collect(join(dir, 'in'), join(dir, 'out'), 'ios', '1.2.0');
	assert.deepEqual(readdirSync(join(dir, 'out')), ['Slyng-1.2.0-ios.ipa', 'Slyng-ios.ipa']);
});

test('a missing file stops the release', () => {
	built('dmg/Slyng_1.2.0_universal.dmg');
	assert.throws(() => collect(join(dir, 'in'), join(dir, 'out'), 'windows', '1.2.0'), /found 0/);
});

test('an unsigned Android app never gets the usual name', () => {
	built('apk/app-universal-release-unsigned.apk', 'bundle/app-universal-release.aab');
	assert.throws(() => collect(join(dir, 'in'), join(dir, 'out'), 'android', '1.2.0'));
	collect(join(dir, 'in'), join(dir, 'unsigned'), 'android-unsigned', '1.2.0');
	assert.ok(readdirSync(join(dir, 'unsigned')).every((name) => name.includes('unsigned')));
});

test('both kinds of Mac are offered the same signed update', () => {
	built('macos/Slyng.app.tar.gz', 'macos/Slyng.app.tar.gz.sig', 'dmg/Slyng_1.2.0_universal.dmg');
	collect(join(dir, 'in'), join(dir, 'out'), 'macos', '1.2.0');
	const latest = manifest(join(dir, 'out'), 'https://example.com/v1.2.0', '1.2.0', new Date(0));
	const update = {
		signature: 'macos/Slyng.app.tar.gz.sig',
		url: 'https://example.com/v1.2.0/Slyng-1.2.0-macos.app.tar.gz'
	};
	assert.deepEqual(latest, {
		version: '1.2.0',
		pub_date: '1970-01-01T00:00:00.000Z',
		platforms: { 'darwin-aarch64': update, 'darwin-x86_64': update }
	});
});
