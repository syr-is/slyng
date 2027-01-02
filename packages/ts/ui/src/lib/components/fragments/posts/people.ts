import { getAuth } from '@slyng/app-core/stores/auth.svelte';
import { ensureFollowGraph } from '@slyng/app-core/stores/follows.svelte';
import { loadPopularTags, loadSuggestions } from '@slyng/app-core/stores/feed.svelte';
import {
	displayName,
	federatedHandle,
	loadProfile,
	resolveProfile
} from '@slyng/app-core/stores/profiles.svelte';
import { getRelations } from '@slyng/app-core/stores/relations.svelte';
import { idpJson } from '@slyng/app-core/idp-fetch';
import { mentionLink, type PopularTag, type PublicProfileData } from '@slyng/types';

const auth = getAuth();
const relations = getRelations();
const homes = new Map<string, Promise<string | null>>();

/**
 * Where someone's account is, as far as this site knows. Never taken from the
 * post: it could send everyone to a made-up profile of that person.
 */
export function homeOf(did: string): Promise<string | null> {
	const { identity } = auth;
	if (!identity) return Promise.resolve(null);
	if (did === identity.did) return Promise.resolve(identity.syr_instance_url);
	const known = relations.instanceFor(did);
	if (known) return Promise.resolve(known);
	const asked = homes.get(did);
	if (asked) return asked;
	const answer = idpJson<{ syr_instance_url: string | null }>(
		`/users/resolve?q=${encodeURIComponent(did)}`
	)
		.then((user) => user.syr_instance_url)
		.catch(() => {
			homes.delete(did);
			return null;
		});
	homes.set(did, answer);
	return answer;
}

export type Suggestion =
	| { kind: 'person'; key: string; did: string; site: string; name: string; handle: string; avatar?: string }
	| { kind: 'tag'; key: string; tag: string };

/** People one may want to mention: friends, those one follows, and active ones here. */
let people: Promise<Map<string, string>> | null = null;
/** Fetches again what it suggests from. Call it when someone starts to write. */
export function prepareSuggestions(): void {
	people = Promise.all([ensureFollowGraph(), loadSuggestions().catch(() => [])]).then(
		async ([follows, active]) => {
			const found = new Map<string, string>();
			for (const f of follows) {
				if (f.followed_provider_url) found.set(f.followed_did, f.followed_provider_url);
			}
			for (const { did, instance_url } of active) found.set(did, instance_url);
			// They are found by name, so wait for those. A slow site must not hold up the rest.
			const names = [...found].slice(0, 100).map(([did, site]) => loadProfile(did, site));
			await Promise.race([Promise.allSettled(names), new Promise((done) => setTimeout(done, 1500))]);
			return found;
		}
	);
	tags = loadPopularTags().catch(() => []);
}
let tags: Promise<PopularTag[]> | null = null;

function person(did: string, site: string): Suggestion & { kind: 'person' } {
	const profile = resolveProfile(did, site);
	return {
		kind: 'person',
		key: did,
		did,
		site,
		name: displayName(profile, did),
		handle: federatedHandle(profile, did),
		avatar: profile.avatar_url ?? undefined
	};
}

const usernames = new Map<string, Promise<string | null>>();
/** The ID behind a username of this site. */
function byUsername(username: string): Promise<string | null> {
	const asked = usernames.get(username);
	if (asked) return asked;
	const answer = idpJson<{ data: PublicProfileData }>(
		`/public/profile/${encodeURIComponent(username)}`
	)
		.then(({ data }) => data.did)
		.catch(() => null);
	usernames.set(username, answer);
	return answer;
}

async function suggestPeople(query: string, limit: number): Promise<Suggestion[]> {
	if (!people) prepareSuggestions();
	const known = new Map(await people);
	for (const did of relations.friends) {
		const site = relations.instanceFor(did);
		if (site) known.set(did, site);
	}
	const q = query.toLowerCase();
	const found = [...known]
		.filter(([did]) => did !== auth.identity?.did)
		.filter(([did]) => !relations.isBlocked(did) && !relations.isIgnored(did))
		// Until then only the ID is known, which must not end up in a post as a name.
		.filter(([did, site]) => hasName(resolveProfile(did, site)))
		.map(([did, site]) => person(did, site))
		.filter((p) => p.name.toLowerCase().includes(q) || p.handle.toLowerCase().includes(q))
		.sort((a, b) => rank(a, q) - rank(b, q) || a.name.localeCompare(b.name))
		.slice(0, limit);
	if (query.length >= 2 && !found.some((p) => p.handle.toLowerCase().split('@')[0] === q)) {
		const did = await byUsername(query);
		const site = did && did !== auth.identity?.did && !relations.isBlocked(did) && (await homeOf(did));
		if (did && site && !found.some((p) => p.did === did)) {
			if (hasName(await loadProfile(did, site))) found.push(person(did, site));
		}
	}
	return found;
}
const hasName = (p: { loading: boolean; error?: boolean }) => !p.loading && !p.error;
const rank = (p: { name: string }, q: string) => (p.name.toLowerCase().startsWith(q) ? 0 : 1);

async function suggestTags(query: string, limit: number): Promise<Suggestion[]> {
	if (!tags) prepareSuggestions();
	const q = query.normalize('NFKC').toLowerCase();
	return ((await tags) ?? [])
		.filter(({ tag }) => tag.startsWith(q) && tag !== q)
		.slice(0, limit)
		.map(({ tag }) => ({ kind: 'tag', key: `#${tag}`, tag }));
}

/** What fits after an @ or a #. */
export const suggest = (sign: string, query: string, limit = 6): Promise<Suggestion[]> =>
	sign === '@' ? suggestPeople(query, limit) : suggestTags(query, limit);

/** Someone who was picked while typing plain text, where only the name shows. */
export interface Picked {
	text: string;
	did: string;
	site: string;
}

/** `@Name`, or with the handle if another picked person has the same name. */
export function pickedText(p: { did: string; name: string; handle: string }, picked: Picked[]): string {
	const name = `@${p.name.replace(/\s+/g, ' ').trim()}`;
	return picked.some((other) => other.text === name && other.did !== p.did) ? `@${p.handle}` : name;
}

/** The text with links where picked people are mentioned. */
export function withMentions(text: string, picked: Picked[]): string {
	if (!picked.length) return text;
	const byText = new Map(picked.map((p) => [p.text, p]));
	const names = [...byText.keys()]
		.sort((a, b) => b.length - a.length)
		.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
	const any = new RegExp(`(?<![\\p{L}\\p{N}_])(?:${names.join('|')})(?![\\p{L}\\p{N}_])`, 'gu');
	return text.replace(any, (found) => {
		const p = byText.get(found);
		return p ? mentionLink(found.slice(1), p.did, p.site) : found;
	});
}
