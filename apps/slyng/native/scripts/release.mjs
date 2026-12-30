/**
 * The parts of a release that .github/workflows/native.yml can't say in a line.
 *
 *   version [tag]                 print the version, and fail if the tag is another one
 *   config <file>                 write the settings `tauri --config` adds for a release
 *   collect <from> <to> <system>  copy the finished files under the names people download
 *   manifest <dir> <url>          write latest.json, which the installed apps look at
 */

import {
	copyFileSync,
	existsSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	writeFileSync
} from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const packageJson = new URL('../package.json', import.meta.url);

export function releaseVersion(
	tag,
	version = JSON.parse(readFileSync(packageJson, 'utf8')).version
) {
	if (tag && tag.replace(/^v/, '') !== version) {
		throw new Error(
			`The release is ${tag}, but apps/slyng/native/package.json says ${version}. Make them the same.`
		);
	}
	return version;
}

/**
 * Updates need all three: where to look, the key to check them with, and the
 * key to sign them. With one missing the app would only ever fail to update.
 */
export function releaseConfig({ UPDATER_ENDPOINT, UPDATER_PUBLIC_KEY, CAN_SIGN_UPDATES }) {
	// The pages are built once, before this, and shared by every system.
	const config = { build: { beforeBuildCommand: null } };
	if (!UPDATER_ENDPOINT || !UPDATER_PUBLIC_KEY || CAN_SIGN_UPDATES !== 'true') return config;
	return {
		...config,
		bundle: { createUpdaterArtifacts: true },
		plugins: {
			updater: {
				pubkey: UPDATER_PUBLIC_KEY,
				endpoints: [UPDATER_ENDPOINT],
				// Stops an old release being passed off as a new one.
				requireSignedVersion: true
			}
		}
	};
}

/** `targets` are the updater's names for who should get the file. */
const FILES = {
	macos: [
		{ ends: '.dmg', name: 'macos.dmg' },
		{
			ends: '.app.tar.gz',
			name: 'macos.app.tar.gz',
			targets: ['darwin-aarch64', 'darwin-x86_64'],
			updateOnly: true
		}
	],
	windows: [
		{
			ends: '-setup.exe',
			name: 'windows-x64.exe',
			targets: ['windows-x86_64']
		}
	],
	linux: [
		{
			ends: '.AppImage',
			name: 'linux-x64.AppImage',
			targets: ['linux-x86_64-appimage']
		},
		{ ends: '.deb', name: 'linux-x64.deb', targets: ['linux-x86_64-deb'] },
		{ ends: '.rpm', name: 'linux-x64.rpm', targets: ['linux-x86_64-rpm'] }
	],
	android: [
		{ ends: '-release.apk', name: 'android.apk' },
		{ ends: '-release.aab', name: 'android.aab' }
	],
	// Android refuses to install these, so they mustn't get the usual names.
	'android-unsigned': [
		{ ends: '-release-unsigned.apk', name: 'android-unsigned.apk' },
		{ ends: '-release.aab', name: 'android-unsigned.aab' }
	]
};

export function collect(from, to, system, version) {
	const built = readdirSync(from, { recursive: true }).map(String);
	mkdirSync(to, { recursive: true });
	for (const { ends, name, updateOnly } of FILES[system]) {
		const found = built.filter((path) => path.endsWith(ends));
		// Only made when updates are on.
		if (updateOnly && !found.length) continue;
		if (found.length !== 1) {
			throw new Error(`Expected one file ending in ${ends} in ${from}, found ${found.length}`);
		}
		const file = join(from, found[0]);
		copyFileSync(file, join(to, `Slyng-${version}-${name}`));
		if (!updateOnly) copyFileSync(file, join(to, `Slyng-${name}`));
		if (existsSync(`${file}.sig`)) {
			copyFileSync(`${file}.sig`, join(to, `Slyng-${version}-${name}.sig`));
		}
	}
}

/** Null when nothing is signed, so there are no updates to offer. */
export function manifest(dir, url, version, now = new Date()) {
	const platforms = {};
	for (const { name, targets = [] } of Object.values(FILES).flat()) {
		const file = `Slyng-${version}-${name}`;
		if (!existsSync(join(dir, `${file}.sig`))) continue;
		const signature = readFileSync(join(dir, `${file}.sig`), 'utf8').trim();
		for (const target of targets) platforms[target] = { signature, url: `${url}/${file}` };
	}
	if (!Object.keys(platforms).length) return null;
	return { version, pub_date: now.toISOString(), platforms };
}

function run([command, ...args]) {
	const version = releaseVersion(command === 'version' ? args[0] : undefined);
	switch (command) {
		case 'version':
			return console.log(version);
		case 'config':
			return writeFileSync(args[0], JSON.stringify(releaseConfig(process.env), null, 2));
		case 'collect':
			return collect(args[0], args[1], args[2], version);
		case 'manifest': {
			const latest = manifest(args[0], args[1], version);
			if (latest) writeFileSync(join(args[0], 'latest.json'), JSON.stringify(latest, null, 2));
			return;
		}
		default:
			throw new Error(`Unknown command: ${command}`);
	}
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	try {
		run(process.argv.slice(2));
	} catch (err) {
		console.error(`${process.env.GITHUB_ACTIONS ? '::error::' : ''}${err.message}`);
		process.exit(1);
	}
}
