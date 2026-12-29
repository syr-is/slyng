/**
 * The comparison table. Every claim about another app comes from that
 * project's own pages, read on `checked`; re-read them before changing a row.
 */
export const checked = '29 December 2026';

export type Answer = { mark: 'yes' | 'no' | 'soon' | 'unknown'; text: string };

const yes = (text = 'Yes'): Answer => ({ mark: 'yes', text });
const no = (text = 'No'): Answer => ({ mark: 'no', text });
const soon = (text: string): Answer => ({ mark: 'soon', text });
const unknown: Answer = { mark: 'unknown', text: 'Not stated' };

export const apps = ['Slyng', 'Discord', 'Stoat', 'Fluxer'] as const;

export const rows: { label: string; answers: [Answer, Answer, Answer, Answer] }[] = [
	{ label: 'Run your own server', answers: [yes(), no(), yes(), yes()] },
	{
		label: 'Servers share identities',
		answers: [yes('Profiles, posts, follows'), no(), no(), soon('Planned for early 2027')]
	},
	{
		label: 'Move your account, keep your ID',
		answers: [yes(), no(), unknown, soon('Planned, address changes')]
	},
	{
		label: 'Source code',
		answers: [
			soon('Public, licence pending'),
			no('Closed'),
			yes('Open, AGPL-3.0'),
			yes('Open, AGPL-3.0')
		]
	},
	{
		label: 'End-to-end encrypted calls',
		answers: [soon('Planned'), yes('Yes, except stages'), unknown, soon('Planned')]
	},
	{
		label: 'End-to-end encrypted messages',
		answers: [soon('Planned'), no(), unknown, soon('DMs planned for 2027')]
	},
	{ label: 'Bots and webhooks', answers: [soon('Planned'), yes(), yes('Bots'), yes()] },
	{ label: 'Threads', answers: [no('Not yet'), yes(), unknown, yes()] },
	{
		label: 'Phone apps',
		answers: [soon('Built, release pending'), yes(), yes(), yes()]
	}
];

export const sources = [
	{
		name: 'Discord',
		url: 'https://discord.com/blog/every-voice-and-video-call-on-discord-is-now-end-to-end-encrypted'
	},
	{ name: 'Stoat', url: 'https://developers.stoat.chat/faq/' },
	{ name: 'Fluxer', url: 'https://fluxer.com/roadmap' }
];
