import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { stringToRecordId } from '@slyng/types';
import { VoiceStateRepository, type VoiceStateRow } from './voice.repository';
import { ChannelRepository } from '../channel/channel.repository';
import { LiveKitService } from './livekit.service';
import { maxBotCalls, TooManyCalls } from './too-many-calls';

/** One account in one call. */
export interface VoiceState {
	user_id: string;
	channel_id: string;
	server_id: string;
	self_mute: boolean;
	self_deaf: boolean;
	/** By a moderator. */
	server_mute: boolean;
	server_deaf: boolean;
	has_camera: boolean;
	has_screen: boolean;
	joined_at: Date;
}

type Moderated = Pick<VoiceState, 'server_mute' | 'server_deaf'>;
/** How someone comes in. */
type Entrance = Moderated &
	Partial<Pick<VoiceState, 'self_mute' | 'self_deaf' | 'has_camera' | 'has_screen'>>;

/** Only for accounts the server knows are bots. People are in one call at a time. */
export interface BotJoin {
	/** The connection it joins with. Losing that ends the call. */
	by: object;
	/** Stay in the others too. Bots from before 1.4 expect to leave them. */
	beside: boolean;
}

/** LiveKit takes the way in for this long. */
const ADMISSION_MS = 60_000;
const LOOK_AGAIN_MS = 500;

@Injectable()
export class VoiceService {
	// In-memory for fast lookups — persisted to DB for crash recovery.
	/** Person or bot → channel → where they are. */
	private readonly states = new Map<string, Map<string, VoiceState>>();
	/** Which connection of a bot each of its calls belongs to. */
	private readonly owners = new WeakMap<VoiceState, object>();
	/** Joining and leaving go one after the other for each account. */
	private readonly turns = new Map<string, Promise<unknown>>();
	/** Bot → channels it was given a way into, and when. 0 once it said it left. */
	private readonly admitted = new Map<string, Map<string, number>>();
	/** Calls a bot can be in at once. */
	readonly maxBotCalls: number;

	constructor(
		private readonly voiceStates: VoiceStateRepository,
		private readonly channels: ChannelRepository,
		private readonly livekit: LiveKitService,
		config: ConfigService
	) {
		this.maxBotCalls = maxBotCalls(config);
	}

	private inTurn<T>(userId: string, run: () => Promise<T>): Promise<T> {
		const turn = (this.turns.get(userId) ?? Promise.resolve()).then(run);
		const done = turn.then(
			() => {},
			() => {}
		);
		this.turns.set(userId, done);
		void done.then(() => this.turns.get(userId) === done && this.turns.delete(userId));
		return turn;
	}

	/**
	 * A person leaves whatever call they were in. `left` has what ended, for
	 * telling others.
	 */
	async join(
		userId: string,
		channelId: string,
		serverId: string,
		entrance: Entrance,
		bot?: BotJoin
	): Promise<{ state: VoiceState; left: VoiceState[] }> {
		if (!serverId) {
			const channel = await this.channels.findById(channelId);
			// A missing channel and a DM channel both used to collapse to '',
			// persisting a voice state for a channel that doesn't exist. Only the
			// DM case is legitimate: DM channels genuinely have no server_id.
			if (!channel) throw new NotFoundException('Channel not found');
			serverId = channel.server_id ? stringToRecordId.encode(channel.server_id) : '';
		}
		return this.inTurn(userId, async () => {
			const others = this.getUserStates(userId).filter((s) => s.channel_id !== channelId);
			const left = bot ? others.filter((s) => !bot.beside && this.belongsTo(s, bot.by)) : others;
			if (bot && others.length - left.length >= this.maxBotCalls) {
				throw new TooManyCalls(this.maxBotCalls);
			}

			const state: VoiceState = {
				user_id: userId,
				channel_id: channelId,
				server_id: serverId,
				self_mute: false,
				self_deaf: false,
				has_camera: false,
				has_screen: false,
				...entrance,
				joined_at: new Date()
			};
			// Nobody sees them in two calls, or in none, while this is saved.
			for (const gone of left) this.forget(gone);
			const calls = this.states.get(userId) ?? new Map<string, VoiceState>();
			this.states.set(userId, calls.set(channelId, state));
			if (bot) this.owners.set(state, bot.by);

			// With no other call, also the rows from before the server stopped.
			if (others.length === left.length) await this.deleteRow(userId);
			else for (const gone of [...left, state]) await this.deleteRow(userId, gone);
			await this.voiceStates.create({
				...state,
				...(bot && { bot: true }),
				// The row stores links where VoiceState holds strings.
				channel_id: stringToRecordId.decode(channelId),
				server_id: serverId ? stringToRecordId.decode(serverId) : null,
				updated_at: new Date()
			});
			return { state, left };
		});
	}

	/** Out of these calls, or all of them. With `by`, only what that connection joined. */
	async leave(
		userId: string,
		{ channelIds, by }: { channelIds?: string[]; by?: object } = {}
	): Promise<VoiceState[]> {
		return this.inTurn(userId, async () => {
			const left = this.getUserStates(userId).filter(
				(s) => (!channelIds || channelIds.includes(s.channel_id)) && (!by || this.belongsTo(s, by))
			);
			for (const state of left) this.forget(state);
			for (const state of left) await this.deleteRow(userId, state);
			return left;
		});
	}

	handOver(state: VoiceState, by: object): void {
		this.owners.set(state, by);
	}

	/** Those from before a restart belong to whoever asks first. */
	private belongsTo(state: VoiceState, by: object): boolean {
		return (this.owners.get(state) ?? by) === by;
	}

	private forget({ user_id, channel_id }: VoiceState): void {
		const calls = this.states.get(user_id);
		calls?.delete(channel_id);
		if (!calls?.size) this.states.delete(user_id);
		const admitted = this.admitted.get(user_id);
		if (admitted?.has(channel_id)) admitted.set(channel_id, 0);
	}

	private deleteRow(userId: string, state?: VoiceState): Promise<void> {
		return this.voiceStates.deleteWhere({
			user_id: userId,
			...(state && { channel_id: stringToRecordId.decode(state.channel_id) })
		});
	}

	/**
	 * Before a bot gets a way into a call. Throws `TooManyCalls` if it has as
	 * many as it can. Ways in that it never told us about count as well, for as
	 * long as LiveKit says it is there.
	 */
	async admitBot(botId: string, channelId: string): Promise<void> {
		const calls = this.admitted.get(botId) ?? new Map<string, number>();
		this.admitted.set(botId, calls);
		const isFull = () => {
			const known = this.getUserStates(botId).map((s) => s.channel_id);
			const all = new Set([...calls.keys(), ...known]);
			all.delete(channelId);
			return all.size >= this.maxBotCalls;
		};
		for (let look = 0; look < 2 && isFull(); look++) {
			// It may be on its way out of one right now.
			if (look) await new Promise((done) => setTimeout(done, LOOK_AGAIN_MS));
			const old = Date.now() - ADMISSION_MS;
			const unsure = [...calls]
				.filter(([id, at]) => at < old && !this.getState(botId, id))
				.map(([id]) => id);
			const found = await this.livekit.peopleIn(unsure);
			for (const id of unsure) {
				if (!found.get(id)?.some((p) => p.identity === botId)) calls.delete(id);
			}
		}
		if (isFull()) throw new TooManyCalls(this.maxBotCalls);
		calls.set(channelId, Date.now());
	}

	async updateState(
		userId: string,
		channelId: string,
		selfMute: boolean,
		selfDeaf: boolean
	): Promise<VoiceState | null> {
		const state = this.getState(userId, channelId);
		if (!state) return null;

		state.self_mute = selfMute;
		state.self_deaf = selfDeaf;
		await this.voiceStates.mergeWhere(
			{ user_id: userId, channel_id: stringToRecordId.decode(channelId) },
			{ self_mute: selfMute, self_deaf: selfDeaf, updated_at: new Date() }
		);
		return state;
	}

	/** A moderator muted or deafened them, or undid it. */
	setModerated(userId: string, channelId: string, moderated: Moderated): VoiceState | null {
		const state = this.getState(userId, channelId);
		return state ? Object.assign(state, moderated) : null;
	}

	updateVideoState(
		userId: string,
		channelId: string,
		hasCamera: boolean,
		hasScreen: boolean
	): VoiceState | null {
		const state = this.getState(userId, channelId);
		if (!state) return null;
		state.has_camera = hasCamera;
		state.has_screen = hasScreen;
		return state;
	}

	private *all(): Generator<VoiceState> {
		for (const calls of this.states.values()) yield* calls.values();
	}

	getChannelUsers(channelId: string): VoiceState[] {
		return [...this.all()].filter((s) => s.channel_id === channelId);
	}

	/**
	 * All voice states in a server, grouped by channel_id. Used for initial
	 * snapshot when a client enters the server — so voice-channel user lists
	 * are populated without waiting for a join/leave event.
	 */
	getByServer(serverId: string): Record<string, VoiceState[]> {
		const out: Record<string, VoiceState[]> = {};
		for (const s of this.all()) {
			if (s.server_id !== serverId) continue;
			(out[s.channel_id] ||= []).push(s);
		}
		return out;
	}

	/** The same for direct and group calls. */
	getByChannels(channelIds: string[]): Record<string, VoiceState[]> {
		const calls = channelIds.map((id) => [id, this.getChannelUsers(id)] as const);
		return Object.fromEntries(calls.filter(([, users]) => users.length));
	}

	getState(userId: string, channelId: string): VoiceState | null {
		return this.states.get(userId)?.get(channelId) ?? null;
	}

	/** One at most for a person, and any number for a bot. */
	getUserStates(userId: string): VoiceState[] {
		return [...(this.states.get(userId)?.values() ?? [])];
	}

	/**
	 * Rehydrate presence after a restart.
	 *
	 * Rows must be mapped, not spread: they store `channel_id` / `server_id` as
	 * `RecordId` links while `VoiceState` holds encoded strings. The previous
	 * `row as any` put raw links into the map, so every downstream string
	 * comparison — `s.channel_id === channelId` in `getChannelUsers`,
	 * `s.server_id !== serverId` in `getByServer` — silently stopped matching,
	 * and reloaded presence was invisible to clients.
	 *
	 * Rows with no `channel_id` are skipped: a state not in a channel is not
	 * presence. `has_camera` / `has_screen` default to false — video state is
	 * renegotiated by the client on reconnect, never trusted from storage.
	 */
	async loadFromDb(): Promise<void> {
		const rows = await this.voiceStates.findMany();
		const joinedAt = (row: VoiceStateRow) => new Date(row.joined_at ?? 0).getTime();
		for (const row of rows.sort((a, b) => joinedAt(a) - joinedAt(b))) {
			if (!row.channel_id) continue;
			const channelId = stringToRecordId.encode(row.channel_id);
			// The latest counts for a person, should there ever be two.
			const calls = (row.bot && this.states.get(row.user_id)) || new Map<string, VoiceState>();
			this.states.set(row.user_id, calls);
			calls.set(channelId, {
				user_id: row.user_id,
				channel_id: channelId,
				server_id: row.server_id ? stringToRecordId.encode(row.server_id) : '',
				self_mute: row.self_mute ?? false,
				self_deaf: row.self_deaf ?? false,
				server_mute: row.server_mute ?? false,
				server_deaf: row.server_deaf ?? false,
				has_camera: false,
				has_screen: false,
				joined_at: row.joined_at ?? new Date()
			});
		}
	}
}
