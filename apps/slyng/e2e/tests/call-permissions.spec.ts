import { Permissions } from '@slyng/types';
import { createRequire } from 'node:module';
import { expect, test, type Page } from '@playwright/test';
import { makeGrpcBot } from '../lib/bot';
import {
	CALL_KEYS,
	eavesdrop,
	framesShown,
	loudest,
	peopleInCall,
	quietShare,
	received
} from '../lib/call';
import { startCallBot } from '../lib/call-bot';
import { WEB_URL } from '../lib/env';
import { makeServer, signUp, type Person, type Space } from '../lib/people';

const enc = encodeURIComponent;
const BASE = Permissions.READ_MESSAGES | Permissions.CONNECT;
const join = (page: Page) => page.getByRole('button', { name: 'Join voice' }).click();
const connected = (page: Page) => expect(page.getByText('Voice Connected')).toBeVisible();
/** Hears someone, and not just the noise of what can't be decrypted. */
async function hears(page: Page) {
	await expect.poll(() => loudest(page)).toBeGreaterThan(0.05);
	await expect.poll(() => quietShare(page)).toBeGreaterThan(0.3);
}
const hearsNothing = (page: Page) => expect.poll(() => loudest(page)).toBeLessThan(0.001);

async function setEveryone(owner: Person, space: Space, permissions: bigint) {
	const roles = await owner.ok('GET', `/servers/${space.id}/roles`);
	const { id } = roles.find((r: { is_default?: boolean }) => r.is_default);
	await owner.ok('PATCH', `/roles/${id}`, { permissions: permissions.toString() });
}
const makeRoom = (owner: Person, members: Person[]) =>
	makeServer(owner, members, [{ name: 'Workbench', type: 'voice' }]);

test('speaking needs its permission, also when a role changes during the call', async ({
	browser
}) => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const space = await makeRoom(maren, [teo]);
	await setEveryone(maren, space, BASE);

	const hers = await maren.open(browser, space.url('Workbench'));
	const his = await teo.open(browser, space.url('Workbench'));
	await join(hers);
	await connected(hers);
	await join(his);
	await connected(his);
	await expect(his.getByText("You don't have permission to speak in this channel")).toBeVisible();
	for (const name of ["You can't unmute yourself", 'Turn on camera', 'Share']) {
		await expect(his.getByRole('button', { name })).toBeDisabled();
	}
	await his.screenshot({ path: test.info().outputPath('listening.png') });
	// He hears her. She has nothing to hear.
	await hears(his);
	await hearsNothing(hers);

	// Now he may. The microphone waits until he opens it himself.
	await setEveryone(maren, space, BASE | Permissions.SPEAK);
	await expect(his.getByText("You don't have permission")).toHaveCount(0);
	await his.getByRole('button', { name: 'Unmute' }).click();
	await his.getByRole('button', { name: 'Turn on camera' }).click();
	await hears(hers);
	await expect.poll(() => framesShown(hers)).toBeGreaterThan(5);

	// And no longer, without leaving the call.
	const before = await peopleInCall(space.channels.Workbench);
	await setEveryone(maren, space, BASE);
	await hearsNothing(hers);
	await expect.poll(() => framesShown(hers)).toBe(0);
	await expect(his.getByText("You don't have permission to speak in this channel")).toBeVisible();
	await hears(his);
	expect(await peopleInCall(space.channels.Workbench)).toEqual(before);

	await setEveryone(maren, space, BASE | Permissions.SPEAK);
	await hears(hers);

	// The same with a rule for this one channel.
	const everyone = (await maren.ok('GET', `/servers/${space.id}/roles`)).find(
		(r: { is_default?: boolean }) => r.is_default
	);
	await maren.ok('PUT', `/servers/${space.id}/overrides`, {
		scope_type: 'channel',
		scope_id: space.channels.Workbench,
		target_type: 'role',
		target_id: everyone.id,
		allow: '0',
		deny: String(Permissions.SPEAK)
	});
	await hearsNothing(hers);
});

test('a bot is held to the permission to speak', async ({ browser }) => {
	const maren = await signUp('Maren');
	const space = await makeRoom(maren, []);
	const bot = await makeGrpcBot(maren);
	await maren.ok('POST', `/servers/${space.id}/bots`, { did: bot.did });
	const page = await maren.open(browser, space.url('Workbench'));
	await join(page);
	await connected(page);

	const running = startCallBot(bot.token, space.channels.Workbench);
	try {
		await expect.poll(() => loudest(page)).toBeGreaterThan(0.05);
		await setEveryone(maren, space, BASE);
		await hearsNothing(page);
		// It starts again before LiveKit noticed that it was gone, stays without
		// the permission, and is heard once it has it.
		running.kill();
		const quiet = startCallBot(bot.token, space.channels.Workbench);
		try {
			await expect.poll(() => quiet.last?.members[0]?.ready, { timeout: 20_000 }).toBe(true);
			await hearsNothing(page);
			await setEveryone(maren, space, BASE | Permissions.SPEAK);
			await expect.poll(() => loudest(page)).toBeGreaterThan(0.05);
			await setEveryone(maren, space, BASE);
			await hearsNothing(page);
		} finally {
			quiet.kill();
		}
	} finally {
		running.kill();
		bot.close();
	}
});

test('a moderator mutes and deafens someone, for everyone and past a new start', async ({
	browser
}) => {
	const [maren, teo, wick] = await Promise.all([signUp('Maren'), signUp('Teo'), signUp('Wick')]);
	const space = await makeRoom(maren, [teo, wick]);
	const { Workbench } = space.channels;
	const role = await maren.ok('POST', `/servers/${space.id}/roles`, {
		name: 'Moderators',
		permissions: String(Permissions.MUTE_MEMBERS | Permissions.DEAFEN_MEMBERS)
	});
	await maren.ok('POST', `/servers/${space.id}/members/${enc(teo.did)}/roles/${role.id}`);
	const limit = (who: Person, whom: Person, what: string, method = 'PUT') =>
		who.call(method, `/servers/${space.id}/members/${enc(whom.did)}/${what}`);

	// Only downwards, and not by just anyone.
	for (const what of ['mute', 'deafen']) {
		expect((await limit(wick, teo, what)).status).toBe(403);
		expect((await limit(teo, maren, what)).status).toBe(400);
		expect((await limit(teo, teo, what)).status).toBe(400);
	}

	const his = await teo.open(browser, space.url('Workbench'));
	const theirs = await wick.open(browser, space.url('Workbench'));
	await join(his);
	await connected(his);
	await join(theirs);
	await connected(theirs);
	await hears(his);
	await theirs.getByRole('button', { name: 'Turn on camera' }).click();
	await expect.poll(() => framesShown(his)).toBeGreaterThan(5);

	const sidebar = his.getByRole('button', { name: 'Moderate Wick' }).first();
	await sidebar.click();
	await his.getByRole('menuitem', { name: 'Mute for everyone' }).click();
	await expect(theirs.getByText('A moderator muted you.')).toBeVisible();
	await expect(theirs.getByRole('button', { name: "You can't unmute yourself" })).toBeDisabled();
	await expect(his.getByRole('img', { name: 'Muted by a moderator' }).first()).toBeVisible();
	await his.screenshot({ path: test.info().outputPath('muted.png') });
	await theirs.screenshot({ path: test.info().outputPath('muted-me.png') });
	await hearsNothing(his);
	// The picture stays.
	await expect.poll(() => framesShown(his)).toBeGreaterThan(5);

	// Joining again doesn't help, nor leaving the server.
	await theirs.getByTitle('Disconnect').click();
	await join(theirs);
	await connected(theirs);
	await expect(theirs.getByText('A moderator muted you.')).toBeVisible();
	await hearsNothing(his);
	await theirs.getByTitle('Disconnect').click();
	await wick.ok('DELETE', `/servers/${space.id}/members/@me`);
	const invite = await maren.ok('POST', `/servers/${space.id}/invites`, {});
	await wick.ok('POST', `/invites/${invite.code}`, {});
	await theirs.goto(space.url('Workbench'));
	await join(theirs);
	await connected(theirs);
	await expect(theirs.getByText('A moderator muted you.')).toBeVisible();
	await hearsNothing(his);

	await his.getByRole('button', { name: 'Moderate Wick' }).first().click();
	await his.getByRole('menuitem', { name: 'Let them speak' }).click();
	await expect(theirs.getByText('A moderator muted you.')).toHaveCount(0);
	await theirs.getByRole('button', { name: 'Unmute' }).click();
	await hears(his);

	// Deafened, they get nothing, and can still be heard.
	await hears(theirs);
	expect((await limit(teo, wick, 'deafen')).status).toBe(200);
	await expect(theirs.getByText('A moderator deafened you')).toBeVisible();
	await hearsNothing(theirs);
	await expect(his.getByRole('img', { name: 'Deafened by a moderator' }).first()).toBeVisible();
	await hears(his);
	// Someone new comes meanwhile, so there are new keys.
	const hers = await maren.open(browser, space.url('Workbench'));
	await join(hers);
	await connected(hers);
	await hears(hers);
	await hearsNothing(theirs);
	await his.getByTitle('Disconnect').click();
	expect((await limit(teo, wick, 'deafen', 'DELETE')).status).toBe(200);
	await hears(theirs);

	const { items } = await maren.ok('GET', `/servers/${space.id}/audit-log`);
	const actions = items.map((e: { action: string }) => e.action);
	for (const action of ['member_mute', 'member_unmute', 'member_deafen', 'member_undeafen']) {
		expect(
			actions.filter((a: string) => a === action),
			action
		).toHaveLength(1);
	}
	expect(
		(await wick.call('POST', '/voice/token', { channel_id: Workbench, ...CALL_KEYS })).status
	).toBeLessThan(300);
});

test('a bot mutes and deafens too, and sees it', async () => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const space = await makeRoom(maren, [teo]);
	const bot = await makeGrpcBot(maren);
	const both = Permissions.MUTE_MEMBERS | Permissions.DEAFEN_MEMBERS;
	await maren.ok('PATCH', `/bots/${enc(bot.did)}`, { install_permissions: String(both) });
	await maren.ok('POST', `/servers/${space.id}/bots`, { did: bot.did });
	await bot.connect({ members: true });
	await bot.next('ready');
	const who = { server_id: space.id, user_id: teo.did };
	const refused = await bot.call('SetMemberMute', { ...who, on: true }).catch((e) => e);
	expect(refused.metadata.get('missing-permission')).toEqual(['MUTE_MEMBERS']);

	await maren.ok('POST', `/servers/${space.id}/roles`, { name: 'x', permissions: '0' });
	const role = await maren.ok('POST', `/servers/${space.id}/roles`, {
		name: 'Moderators',
		permissions: String(both)
	});
	await maren.ok('POST', `/servers/${space.id}/members/${enc(bot.did)}/roles/${role.id}`);
	await bot.call('SetMemberMute', { ...who, on: true });
	await bot.call('SetMemberDeaf', { ...who, on: true });
	await bot.next(
		'member_update',
		(m) => m.user_id === teo.did && m.voice_muted && m.voice_deafened
	);
	await bot.call('SetMemberMute', { ...who, on: false });
	await bot.next(
		'member_update',
		(m) => m.user_id === teo.did && !m.voice_muted && m.voice_deafened
	);
	bot.close();
});

test('sound that a muted person calls a picture is not played', async ({ browser }) => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const space = await makeRoom(maren, [teo]);
	await maren.ok('PUT', `/servers/${space.id}/members/${enc(teo.did)}/mute`);
	const hers = await maren.open(browser, space.url('Workbench'));
	await join(hers);
	await connected(hers);
	const { url, token } = await teo.ok('POST', '/voice/token', {
		channel_id: space.channels.Workbench,
		...CALL_KEYS
	});

	// A client of his own making.
	const page = await browser.newPage();
	await page.goto(`${WEB_URL}/favicon.ico`);
	await page.setContent('<body></body>');
	const path = createRequire(import.meta.url)
		.resolve('livekit-client')
		.replace(/livekit-client\.\w+(\.\w+)?$/, 'livekit-client.umd.js');
	await page.addScriptTag({ path });
	const said = await page.evaluate(
		async ([url, token]) => {
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			const { Room } = (window as any).LivekitClient;
			const room = new Room();
			await room.connect(url, token);
			const [track] = (await navigator.mediaDevices.getUserMedia({ audio: true })).getAudioTracks();
			const publish = (source: string) =>
				room.localParticipant.publishTrack(track.clone(), { source }).then(
					() => 'sent',
					() => 'refused'
				);
			return [await publish('microphone'), await publish('screen_share')];
		},
		[url, token] as const
	);
	const [asSound, asPicture] = said;
	expect(asSound).toBe('refused');
	// LiveKit refuses this too since 1.14. Older ones pass it on, and the app has to ignore it.
	if (asPicture === 'sent') {
		const spy = await eavesdrop(browser, space.channels.Workbench, 'did:web:spy.example');
		await expect.poll(async () => (await received(spy)).bytes).toBeGreaterThan(1000);
	}
	expect(await hers.locator('audio').count()).toBe(0);
});
