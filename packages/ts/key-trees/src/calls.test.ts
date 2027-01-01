import { describe, expect, it } from 'vitest';
import { ABILITY_IDS, covers } from './abilities.js';
import { actionsFor, callBody, CALLS, type CallName } from './calls.js';

const names = Object.keys(CALLS) as CallName[];

describe('calls that can be done for someone', () => {
	it('each need an ability that can be asked for, and each ability does something', () => {
		const actions = names.flatMap((name) => CALLS[name].actions);
		for (const action of actions) {
			expect(ABILITY_IDS.some((id) => covers(id, action))).toBe(true);
		}
		for (const id of ABILITY_IDS) expect(actions.some((action) => covers(id, action))).toBe(true);
	});

	it('use another ability in direct messages than in servers', () => {
		expect(actionsFor('SendMessage', true)).toEqual(['messages.send']);
		expect(actionsFor('SendMessage', false)).toEqual(['dms.send']);
		expect(actionsFor('DeleteMessage', true)).toEqual(['messages.send', 'messages.moderate']);
		expect(actionsFor('AddReaction', false)).toEqual([]);
	});

	it('sign what was sent, and tell apart things that share an ability', () => {
		expect(callBody('KickMember', { server_id: 's', user_id: 'u', reason: 'Spam' })).toEqual({
			kind: 'kick',
			reason: 'Spam',
			seconds: null,
			delete_seconds: null
		});
		expect(callBody('AddReaction', { value: 'x' })).toEqual({
			kind: 'add',
			value: 'x',
			type: 'unicode'
		});
		// Over HTTP it arrives as text.
		expect(callBody('ListMessages', { limit: 5 })).toEqual(
			callBody('ListMessages', { limit: '5' })
		);
		expect(callBody('EditMessage', { content: 'a' }, 'sha256-x')).toMatchObject({
			kind: 'edit',
			edits: 'sha256-x'
		});
	});
});
