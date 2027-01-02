import {
	forwardRef,
	HttpException,
	Inject,
	Injectable,
	Logger,
	Optional
} from '@nestjs/common';
import {
	extractDid,
	extractLocalId,
	WsOp,
	type OwnedStory,
	type PersonStories,
	type StoryAudience,
	type StoryCreate,
	type VisibleStory
} from '@slyng/types';
import { ChatGateway } from '../gateway/chat.gateway';
import {
	CloseFriendRepository,
	FriendshipRepository,
	UserBlockRepository
} from '../relation/relation.repository';
import { FollowRepository } from './idp-interaction.repository';
import { IdpPublicService } from './idp-public.service';
import { audienceOf, maySee, type Relation } from './story-audience';
import { IdpStorageService } from './idp-storage.service';
import { IdpAuditService } from './idp-audit.service';
import { InstanceConfigService } from './instance-config.service';
import {
	FolderRepository,
	LibraryUploadRepository,
	type LibraryUploadRow
} from './idp-content.repository';

const STORY_ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp', 'video/mp4']);
const MAX_STORY_BYTES = 50 * 1024 * 1024;
const DAY = 24 * 60 * 60 * 1000;
/** For a story that isn't public. Apps ask for a new link before it ends. */
export const STORY_LINK_SECONDS = 10 * 60;

/**
 * Owner-side story lifecycle for local accounts: presign → PUT → complete,
 * plus list + delete. Ported from syr's story upload flow
 * (upload.controller.ts::getStoryPutUrl and routes/api/stories/*). Stories
 * are `library_upload` rows flagged `is_story`. The public ones are also
 * `is_public`, and the public 24h reel is served from IdpPublicService. All
 * others have no address of their own: whoever may see them gets a link that
 * ends.
 *
 * Every mutation that changes a DID's active story set broadcasts
 * PROFILE_UPDATE (connected clients re-resolve immediately) and records an
 * IdP audit entry.
 */
@Injectable()
export class StoryService {
	private readonly logger = new Logger(StoryService.name);

	constructor(
		private readonly storage: IdpStorageService,
		private readonly uploads: LibraryUploadRepository,
		private readonly folders: FolderRepository,
		private readonly audit: IdpAuditService,
		private readonly instanceConfig: InstanceConfigService,
		private readonly publicService: IdpPublicService,
		private readonly friendships: FriendshipRepository,
		private readonly closeFriends: CloseFriendRepository,
		private readonly blocks: UserBlockRepository,
		private readonly follows: FollowRepository,
		@Optional() @Inject(forwardRef(() => ChatGateway)) private readonly gateway?: ChatGateway
	) {}

	/**
	 * Presigned PUT for a new story slide. Key:
	 * uploads/{did}/stories/{utcDay}/public/{ulid}, where anyone can read it, or
	 * `private` in place of `public`.
	 */
	async presign(did: string, body: StoryCreate) {
		const audience = body.audience ?? 'public';
		const isPublic = audience === 'public';
		const place = isPublic ? 'public' : 'private';
		if (!STORY_ALLOWED_MIME.has(body.mime_type)) {
			throw new HttpException('Story media must be JPEG, PNG, WebP, or MP4', 400);
		}
		// Stories cap at 50 MB, further clamped by the instance per-file limit.
		await this.instanceConfig.assertFileSize(body.size, MAX_STORY_BYTES);
		const now = new Date();
		const utcDay = now.toISOString().slice(0, 10);

		// Logical folder nesting mirrors syr so P7's library sees the hierarchy.
		const stories = await this.folders.findOrCreate(did, 'stories', null);
		const dayFolder = await this.folders.findOrCreate(did, utcDay, stories.id);
		const folder = await this.folders.findOrCreate(did, place, dayFolder.id);

		let row = await this.uploads.createWithCompositeId(did, {
			filename: body.filename,
			mime_type: body.mime_type,
			size: body.size,
			sha256: body.sha256,
			metadata: body.metadata,
			folder_id: folder.id,
			status: 'pending',
			is_public: isPublic,
			is_story: true,
			...(!isPublic && { audience }),
			created_at: now,
			updated_at: now
		});

		const localId = extractLocalId(row.id);
		const key = `uploads/${did}/stories/${utcDay}/${place}/${localId}`;
		const finalUrl = isPublic ? this.storage.buildUrl(key) : null;

		row = await this.uploads.mergeByComposite(did, localId, {
			key,
			...(finalUrl && { url: finalUrl }),
			updated_at: new Date()
		});

		const signedUrl = await this.storage.presignPut(key, body.mime_type, body.sha256);

		return {
			signed_url: signedUrl,
			final_url: finalUrl ?? '',
			audience,
			upload_id: `${did}/${localId}`,
			did,
			local_id: localId,
			max_bytes: MAX_STORY_BYTES
		};
	}

	/** Verify the object landed in S3, then flip the story to completed + published. */
	async complete(
		did: string,
		localId: string,
		data: { sha256?: string; width?: number; height?: number; duration_seconds?: number }
	): Promise<OwnedStory> {
		const row = await this.requireOwnStory(did, localId);
		if (row.status === 'completed') return this.toOwned(row);
		if (!row.key) throw new HttpException('Story has no storage key', 409);

		const head = await this.storage.headObject(row.key);
		if (!head) {
			throw new HttpException('Uploaded file not found yet — retry shortly', 409);
		}
		if (head.ContentLength !== row.size) {
			throw new HttpException(
				`Size mismatch: expected ${row.size}, got ${head.ContentLength}`,
				400
			);
		}

		const metadata: Record<string, unknown> = { ...(row.metadata ?? {}) };
		if (data.width && Number.isFinite(data.width)) metadata.width = Math.floor(data.width);
		if (data.height && Number.isFinite(data.height)) metadata.height = Math.floor(data.height);
		if (data.duration_seconds && Number.isFinite(data.duration_seconds)) {
			metadata.duration_seconds = Math.floor(data.duration_seconds);
		}

		const now = new Date();
		const updated = await this.uploads.mergeByComposite(did, localId, {
			status: 'completed',
			published_at: row.published_at ? new Date(row.published_at) : now,
			metadata,
			...(data.sha256 ? { sha256: data.sha256 } : {}),
			updated_at: now
		});

		await this.announce(updated);
		void this.audit.record({
			actorDid: did,
			action: 'story_publish',
			targetKind: 'story',
			targetId: localId,
			metadata: { mime_type: updated.mime_type }
		});
		this.logger.log(`Story published ${did.slice(0, 16)}…/${localId}`);
		return this.toOwned(updated);
	}

	/** Every story the owner has (any status), newest first. */
	async listOwn(did: string): Promise<OwnedStory[]> {
		const rows = await this.uploads.findAllStoriesByDid(did);
		return Promise.all(rows.map((r) => this.toOwned(r)));
	}

	/** What this person shows to whoever asks. */
	async visibleOf(viewer: string, did: string): Promise<PersonStories> {
		const [friends, follow, listing, blocked] = await Promise.all([
			this.friendships.friendsOf(viewer),
			this.follows.findByFollowerAndFollowed(viewer, did),
			this.closeFriends.listing(viewer, [did]),
			this.blocks.anyBetween(viewer, [did])
		]);
		const relation: Relation = {
			self: did === viewer,
			friend: friends.includes(did),
			follower: !!follow,
			close: listing.includes(did),
			blocked
		};
		const rows = await this.uploads.findActiveStoriesOf([did], new Date(Date.now() - DAY));
		return this.bundle(
			did,
			rows.filter((r) => maySee(audienceOf(r), relation))
		);
	}

	/** Your own, and those of friends and people you follow, the latest first. */
	async visibleFeed(viewer: string): Promise<PersonStories[]> {
		const [friends, follows, blocked] = await Promise.all([
			this.friendships.friendsOf(viewer),
			this.follows.findByFollower(viewer),
			this.blocks.eitherWay(viewer)
		]);
		const followed = new Set(follows.map((f) => f.followed_did));
		const people = [...new Set([viewer, ...friends, ...followed])];
		const [listing, rows] = await Promise.all([
			this.closeFriends.listing(viewer, friends),
			this.uploads.findActiveStoriesOf(people, new Date(Date.now() - DAY))
		]);
		const byPerson = new Map<string, LibraryUploadRow[]>();
		for (const row of rows) {
			const did = extractDid(row.id);
			const relation: Relation = {
				self: did === viewer,
				friend: friends.includes(did),
				follower: followed.has(did),
				close: listing.includes(did),
				blocked: blocked.includes(did)
			};
			if (!maySee(audienceOf(row), relation)) continue;
			byPerson.set(did, [...(byPerson.get(did) ?? []), row]);
		}
		// They come oldest first, so whoever was the last to add one is at the end.
		const latest = (rows: LibraryUploadRow[]) => +new Date(rows[rows.length - 1].published_at ?? 0);
		const sorted = [...byPerson].sort(([, a], [, b]) => latest(b) - latest(a));
		return Promise.all(sorted.map(([did, rows]) => this.bundle(did, rows)));
	}

	private async bundle(did: string, rows: LibraryUploadRow[]): Promise<PersonStories> {
		return {
			did,
			instance_url: this.publicService.getPublicUrl(),
			for_close_friends: rows.some((r) => audienceOf(r) === 'close_friends'),
			slides: await Promise.all(rows.map((r) => this.toVisible(r)))
		};
	}

	private async toVisible(row: LibraryUploadRow): Promise<VisibleStory> {
		const slide = this.publicService.uploadToSlide(row);
		const audience = audienceOf(row) ?? 'close_friends';
		if (audience === 'public') return { ...slide, audience, expires_at: null };
		const expires_at = new Date(Date.now() + STORY_LINK_SECONDS * 1000).toISOString();
		return { ...slide, audience, url: await this.linkTo(row), expires_at };
	}

	private linkTo(row: LibraryUploadRow): Promise<string> {
		return this.storage.presignGet(row.key as string, STORY_LINK_SECONDS);
	}

	/** Only those who may see it learn that there is something new. */
	private async announce(row: LibraryUploadRow): Promise<void> {
		const did = extractDid(row.id);
		const audience = audienceOf(row);
		if (audience === 'public') {
			this.gateway?.broadcastProfileUpdate(did);
			return;
		}
		for (const to of [did, ...(await this.peopleFor(did, audience))]) {
			this.gateway?.emitToUser(to, { op: WsOp.PROFILE_UPDATE, d: { did } });
		}
	}

	private async peopleFor(did: string, audience: StoryAudience | null): Promise<string[]> {
		if (audience === 'followers') return this.follows.followersOf(did);
		const friends = await this.friendships.friendsOf(did);
		if (audience === 'friends') return friends;
		const close = await this.closeFriends.closeFriendsOf(did);
		return close.filter((c) => friends.includes(c));
	}

	async remove(did: string, localId: string): Promise<void> {
		const row = await this.requireOwnStory(did, localId);
		await this.uploads.deleteByComposite(did, localId);
		if (row.key) await this.storage.deleteObject(row.key);

		await this.announce(row);
		void this.audit.record({
			actorDid: did,
			action: 'story_delete',
			targetKind: 'story',
			targetId: localId
		});
	}

	private async requireOwnStory(did: string, localId: string): Promise<LibraryUploadRow> {
		const row = await this.uploads.findByComposite(did, localId);
		if (!row) throw new HttpException('Story not found', 404);
		// Composite key embeds the owner DID — a mismatch means it isn't theirs.
		if (extractDid(row.id) !== did) throw new HttpException('You do not own this story', 403);
		if (!row.is_story) throw new HttpException('Upload is not a story', 400);
		return row;
	}

	private async toOwned(row: LibraryUploadRow): Promise<OwnedStory> {
		const audience: StoryAudience = audienceOf(row) ?? 'close_friends';
		const isRestricted = audience !== 'public';
		const meta = (row.metadata ?? {}) as Record<string, unknown>;
		const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
		return {
			did: extractDid(row.id),
			local_id: extractLocalId(row.id),
			filename: row.filename,
			mime_type: row.mime_type,
			size: row.size,
			url: isRestricted && row.key ? await this.linkTo(row) : (row.url ?? null),
			status: row.status,
			is_public: row.is_public,
			is_story: row.is_story,
			audience,
			published_at: row.published_at ? new Date(row.published_at).toISOString() : null,
			created_at: new Date(row.created_at).toISOString(),
			updated_at: new Date(row.updated_at).toISOString(),
			width: num(meta.width),
			height: num(meta.height),
			duration_seconds: num(meta.duration_seconds)
		};
	}
}
