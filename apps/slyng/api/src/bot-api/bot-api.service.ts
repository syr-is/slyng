import {
	Injectable,
	Logger,
	type OnApplicationBootstrap,
	type OnModuleDestroy
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
	Server,
	ServerCredentials,
	ServerInterceptingCall,
	status,
	type Metadata,
	type ServerInterceptor,
	type ServerUnaryCall,
	type UntypedServiceImplementation,
	type sendUnaryData
} from '@grpc/grpc-js';
import { ACTION_METADATA, CALLS, toBase64Url } from '@slyng/key-trees';
import { BOT_TOKEN_PREFIX, WsOp } from '@slyng/types';
import type { Subscription } from 'rxjs';
import { AuthService } from '../auth/auth.service';
import { describeError } from '../common/describe-error';
import { ChatGateway } from '../gateway/chat.gateway';
import { CallError, fromHttp, tooMany } from './errors';
import { callApi, type ReplyLimits } from './loopback';
import { botService, decodeRequest, encodeFrame } from './proto';
import { RateLimit } from '../common/rate-limit';
import { maxBotCalls } from '../voice/too-many-calls';
import { ROUTES, type Api, type Route } from './routes';
import { BotSession, type BotStream } from './session';
import { SightService } from './sight.service';
import type { Fields } from './wire';

const MAX_REQUEST = 512 * 1024;
/** Calls one bot can have under way. */
const MAX_CALLS = 30;
const MAX_ACTION = 6000;
const MAX_STREAMS = 5;
const HELLO_MS = 10_000;
const SILENCE_MS = 90_000;

interface Caller {
	did: string;
	tokenId: string;
	authorization: string;
	/** What it signed, for someone or as itself. */
	action?: string;
}

/** A few bytes can unpack into megabytes, before anyone has shown a token. */
const refusePacked: ServerInterceptor = (_, call) => {
	const { incomingEncoding = 'identity' } = call as { incomingEncoding?: string };
	if (incomingEncoding !== 'identity') {
		call.sendStatus({ code: status.UNIMPLEMENTED, details: 'Send requests uncompressed' });
	}
	return new ServerInterceptingCall(call);
};

/**
 * The bot API over gRPC. Calls are passed on to the HTTP API of this same
 * process, and the stream is one more client of the gateway, so a bot can do
 * and see exactly what it could without gRPC.
 */
@Injectable()
export class BotApiService implements OnApplicationBootstrap, OnModuleDestroy {
	private readonly logger = new Logger(BotApiService.name);
	private readonly sessions = new Map<string, BotSession>();
	private readonly streams = new Map<string, number>();
	private readonly calls = new RateLimit(30, 60);
	private readonly underWay = new Map<string, number>();
	private readonly connects = new RateLimit(1 / 5, 10);
	private readonly server = new Server({
		'grpc.max_receive_message_length': MAX_REQUEST,
		'grpc.keepalive_time_ms': 30_000,
		'grpc.keepalive_timeout_ms': 10_000,
		'grpc.max_concurrent_streams': 100,
		'grpc.max_metadata_size': 16 * 1024,
		interceptors: [refusePacked]
	});
	private membership?: Subscription;

	/** The port it listens on, once it does. */
	port: number | null = null;

	constructor(
		private readonly config: ConfigService,
		private readonly auth: AuthService,
		private readonly gateway: ChatGateway,
		private readonly sight: SightService
	) {}

	async onApplicationBootstrap(): Promise<void> {
		const handlers: UntypedServiceImplementation = {
			Connect: (stream: BotStream) => void this.connect(stream)
		};
		for (const [name, route] of Object.entries(ROUTES)) handlers[name] = this.unary(name, route);
		this.server.addService(botService, handlers);

		// A bot can't be following a server it was only just added to.
		this.membership = this.gateway.serverEvents.subscribe(({ serverId, event }) => {
			if (event.op !== WsOp.MEMBER_UPDATE && event.op !== WsOp.MEMBER_REMOVE) return;
			const { user_id } = event.d as { user_id?: string };
			for (const session of this.sessions.values()) {
				if (session.did === user_id) session.recheck(serverId);
			}
		});

		const address = `0.0.0.0:${this.config.get('BOT_GRPC_PORT') || 5179}`;
		await new Promise<void>((done) =>
			this.server.bindAsync(address, ServerCredentials.createInsecure(), (err, port) => {
				if (err) this.logger.error(`Bots cannot connect over gRPC: ${err.message}`);
				else {
					this.port = port;
					this.logger.log(`Bot API listening on port ${port} (gRPC)`);
				}
				done();
			})
		);
	}

	async onModuleDestroy(): Promise<void> {
		this.membership?.unsubscribe();
		for (const session of [...this.sessions.values()]) session.hangUp('The server is restarting');
		let late: NodeJS.Timeout | undefined;
		await Promise.race([
			new Promise<void>((done) => this.server.tryShutdown(() => done())),
			new Promise<void>((done) => (late = setTimeout(done, 1_000)))
		]);
		clearTimeout(late);
		this.server.forceShutdown();
	}

	/** Only bot tokens: a person's session has no business here. */
	private async caller(metadata: Metadata): Promise<Caller> {
		const [authorization] = metadata.get('authorization');
		const bot =
			typeof authorization === 'string' && authorization.startsWith(BOT_TOKEN_PREFIX)
				? await this.auth.findBot(authorization)
				: null;
		if (!bot) throw new CallError(status.UNAUTHENTICATED, 'This bot token is not valid');
		return { did: bot.did, tokenId: bot.token_id, authorization: authorization as string };
	}

	/** Checked where the call is carried out, so that bots on HTTP pass the same checks. */
	private actionIn(metadata: Metadata, name: string): string | undefined {
		const [bytes] = metadata.get(ACTION_METADATA);
		if (bytes === undefined) return undefined;
		if (!Object.hasOwn(CALLS, name) || !Buffer.isBuffer(bytes) || bytes.length > MAX_ACTION) {
			throw fromHttp({
				status: 403,
				data: { code: 'ability_missing', message: `${name} can't be signed`, reason: 'not_offered' }
			});
		}
		return toBase64Url(new Uint8Array(bytes));
	}

	private readonly onError = (err: unknown) =>
		this.logger.error(`Bot session: ${describeError(err)}`);

	private asCallError(err: unknown, what: string): CallError {
		if (err instanceof CallError) return err;
		this.logger.error(`${what} failed: ${describeError(err)}`);
		return new CallError(status.UNAVAILABLE, 'Something went wrong. Try again.');
	}

	// ── Calls ───────────────────────────────────────────────────────────────

	private unary(name: string, route: Route) {
		return async (call: ServerUnaryCall<Buffer, Fields>, done: sendUnaryData<Fields>) => {
			const gone = new AbortController();
			call.on('cancelled', () => gone.abort());
			try {
				const caller = await this.caller(call.metadata);
				// Counted per bot: over the loopback they all share one address.
				caller.action = this.actionIn(call.metadata, name);
				const wait = this.calls.take(caller.did);
				if (wait) throw tooMany(wait);
				const busy = this.underWay.get(caller.did) ?? 0;
				if (busy >= MAX_CALLS) throw tooMany(1_000, 'Too many calls at once');
				this.underWay.set(caller.did, busy + 1);
				try {
					const request = this.read(name, call.request);
					done(null, await route(request, this.api(caller, gone.signal)));
				} finally {
					const left = (this.underWay.get(caller.did) ?? 1) - 1;
					if (left) this.underWay.set(caller.did, left);
					else this.underWay.delete(caller.did);
				}
			} catch (err) {
				if (gone.signal.aborted) {
					return done(new CallError(status.CANCELLED, 'Cancelled'));
				}
				done(this.asCallError(err, name));
			}
		};
	}

	private read(name: string, bytes: Buffer): Fields {
		try {
			return decodeRequest(name, bytes);
		} catch {
			throw new CallError(status.INVALID_ARGUMENT, 'The request could not be read');
		}
	}

	private api({ did, authorization, action }: Caller, signal?: AbortSignal): Api {
		const port = Number(this.config.get('SLYNG_API_PORT', 5175));
		const attempt = (call: string, body?: unknown, limits?: ReplyLimits) => {
			const space = call.indexOf(' ');
			return callApi(
				port,
				authorization,
				{ method: call.slice(0, space), path: call.slice(space + 1), body, action, ...limits },
				signal
			);
		};
		return {
			did,
			attempt,
			send: async (call, body) => {
				const reply = await attempt(call, body);
				if (reply.status >= 300) throw fromHttp(reply);
				return reply.data;
			}
		};
	}

	// ── The stream ──────────────────────────────────────────────────────────

	private async connect(stream: BotStream): Promise<void> {
		// What it says before it is known waits, and there is little room for that.
		const early: Fields[] = [];
		let receive = (frame: Fields) => void (early.length < 10 && early.push(frame));
		let session: BotSession | undefined;
		let heard = Date.now();
		let over = false;
		// Once back, it says again which calls it is in, and what it shows there.
		const frames = new RateLimit(2, 60 + 2 * maxBotCalls(this.config));

		const lost = () => {
			over = true;
			clearInterval(silence);
			session?.drop(stream);
		};
		const refuse = (err: CallError) => {
			clearInterval(silence);
			stream.emit('error', err);
		};
		const silence = setInterval(() => {
			const quiet = Date.now() - heard;
			if (session && !session.isOn(stream)) clearInterval(silence);
			else if (session && quiet > SILENCE_MS) {
				clearInterval(silence);
				session.hangUp('No heartbeat for 90 seconds', { keep: true });
			} else if (!session && quiet > HELLO_MS) {
				over = true;
				refuse(new CallError(status.DEADLINE_EXCEEDED, 'Say hello first'));
			}
		}, 5_000);
		silence.unref();

		stream.on('data', (frame: Fields) => {
			if (over || (session && !session.isOn(stream))) return;
			if (frames.take('')) {
				if (session) return session.hangUp('Too many messages at once');
				over = true;
				return refuse(tooMany(1_000));
			}
			receive(frame);
		});
		stream.on('cancelled', lost);
		stream.on('error', lost);
		stream.on('close', lost);
		stream.on('end', () => {
			// A dropped connection ends as well, just before it says it was cut off.
			setTimeout(() => {
				if (over) return;
				// Saying goodbye properly: there is nothing to come back to.
				over = true;
				clearInterval(silence);
				if (session?.isOn(stream)) session.end();
				stream.end();
			}, 100).unref();
		});

		try {
			const caller = await this.caller(stream.metadata);
			this.countStream(caller.did, stream);
			const wait = this.connects.take(caller.did);
			if (wait) throw tooMany(wait, 'Connecting too often');

			const hello = await new Promise<Fields | null>((resolve) => {
				receive = (frame) => {
					heard = Date.now();
					if (frame.hello) resolve(frame.hello as Fields);
				};
				early.splice(0).forEach(receive);
				stream.once('close', () => resolve(null));
				stream.once('cancelled', () => resolve(null));
			});
			if (!hello || over) return;
			receive = (frame) => {
				heard = Date.now();
				if (session) this.pass(session, frame);
			};

			session = this.resume(caller, hello, stream);
			if (session) return;

			// Starting afresh, so whatever this token left hanging is history.
			for (const old of [...this.sessions.values()]) {
				if (old.tokenId === caller.tokenId && old.waiting) old.end();
			}
			const [me, environment] = await Promise.all([
				ROUTES.GetMe({}, this.api(caller)),
				ROUTES.GetEnvironment({}, this.api(caller))
			]);
			if (over) return;
			session = new BotSession(stream, {
				did: caller.did,
				tokenId: caller.tokenId,
				me,
				environment,
				gateway: this.gateway,
				sight: this.sight,
				encode: encodeFrame,
				onGone: (s) => this.sessions.delete(s.id),
				onError: this.onError
			});
			this.sessions.set(session.id, session);
			if (!(await session.start(caller.authorization)) && !over) {
				session.end();
				throw new CallError(status.UNAUTHENTICATED, 'This bot token is not valid');
			}
		} catch (err) {
			const ended = over;
			over = true;
			session?.end();
			if (!ended) refuse(this.asCallError(err, 'Connect'));
		}
	}

	/** Its own session, opened with the same token, and nobody else's. */
	private resume(caller: Caller, hello: Fields, stream: BotStream): BotSession | undefined {
		const { session_id, last_sequence } = hello;
		const session = this.sessions.get((session_id as string | undefined) ?? '');
		if (!session || session.did !== caller.did || session.tokenId !== caller.tokenId) return;
		return session.resume(stream, Number(last_sequence ?? 0)) ? session : undefined;
	}

	private countStream(did: string, stream: BotStream): void {
		const open = this.streams.get(did) ?? 0;
		if (open >= MAX_STREAMS) {
			throw new CallError(
				status.RESOURCE_EXHAUSTED,
				`A bot can have ${MAX_STREAMS} connections at a time`
			);
		}
		this.streams.set(did, open + 1);
		let counted = true;
		const closed = () => {
			if (!counted) return;
			counted = false;
			const left = (this.streams.get(did) ?? 1) - 1;
			if (left) this.streams.set(did, left);
			else this.streams.delete(did);
		};
		stream.on('cancelled', closed);
		stream.on('close', closed);
		stream.on('finish', closed);
	}

	/** What a bot can say on the stream is what a socket can say. */
	private pass(session: BotSession, frame: Fields): void {
		const say = (op: number, d: unknown) => this.gateway.handleMessage(session, { op, d });
		if (frame.heartbeat) session.tell({ heartbeat: {} });
		else if (frame.presence) say(WsOp.PRESENCE_UPDATE, frame.presence);
		else if (frame.typing) say(WsOp.TYPING_START, frame.typing);
		else if (frame.voice) {
			const { channel_id, ...rest } = frame.voice as Fields;
			say(WsOp.VOICE_STATE_UPDATE, { ...rest, channel_id: channel_id || null });
		}
	}
}
