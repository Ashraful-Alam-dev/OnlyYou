import {
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { and, asc, eq, isNull, or, sql } from 'drizzle-orm';
import type { PgUpdateSetSource } from 'drizzle-orm/pg-core';
import { isSuspended } from '../auth/guards';
import { DISTRICTS, DIVISIONS, isDistrictOf } from '../common/bangladesh';
import { ageOn, dhakaToday } from '../common/dhaka-time';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { blocks, gender, interests, hideCampus, locationPriority, locationScope, matches, objective, photos, profiles, universities, uploads, users, visibility } from '../db/schema';
import { bestMatchKey, discoverKeys, myProfileKey, viewerKey } from '../discover/keys';
import { EmbeddingsQueue } from '../matching/embeddings-queue.service';
import { RedisService } from '../redis/redis.service';
import { CloudinaryService, PhotoVariant } from '../uploads/cloudinary.service';
import { Completion, profileCompletion } from './completion';
import type { UpdateProfileDto, UpdateSettingsDto } from './dto';
import { PhotoMode, PhotoUrls, ProfileReadModel, Relation, photoMode, toPublicProfile } from './public-profile';

/** Anything that can run queries: the Db or a transaction. */
type Tx = Pick<Db, 'select' | 'update' | 'insert' | 'delete' | 'execute'>;

const PROFILE_TTL = 10 * 60;
/** GET /me/profile; short, because `age` changes at Dhaka midnight. */
const MY_PROFILE_TTL = 5 * 60;
/** Signed URLs never expire on the free plan (D-004); the cache just saves re-signing. */
const PURL_TTL = 50 * 60;

export const profileKey = (userId: string) => `profile:${userId}`;

/** The fields profileToText() reads (the university never changes after sign-up). */
const EMBEDDED_FIELDS = ['department', 'profession', 'hobbies', 'bio', 'lifeThoughts', 'objectives', 'partnerPreferences'] as const;
export const purlKeys = (publicId: string) =>
  (['thumb', 'full', 'blurred'] as PhotoVariant[]).map((v) => `purl:${publicId}:${v}`);

@Injectable()
export class ProfilesService {
  private readonly logger = new Logger('Profiles');

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly redis: RedisService,
    private readonly cloudinary: CloudinaryService,
    private readonly embeddings: EmbeddingsQueue,
  ) {}

  // ---------- the ring ----------

  /**
   * Recomputes the ring from the rows as they are inside `tx` and stores the total, so every
   * change to the profile or the photos keeps `profiles.completion` true (lists filter on it).
   */
  async recompute(tx: Tx, userId: string): Promise<Completion> {
    const [row] = await tx
      .select({ p: profiles, verifiedAt: users.emailVerifiedAt })
      .from(profiles)
      .innerJoin(users, eq(users.id, profiles.userId))
      .where(eq(profiles.userId, userId));
    if (!row) throw new NotFoundException('Profile not found.');
    const positions = await tx.select({ position: photos.position }).from(photos).where(eq(photos.userId, userId));
    const completion = profileCompletion({
      ...row.p,
      emailVerified: row.verifiedAt !== null,
      photoPositions: positions.map((p) => p.position),
    });
    await tx
      .update(profiles)
      .set({ completion: completion.total, updatedAt: new Date() })
      .where(eq(profiles.userId, userId));
    return completion;
  }

  /** Locks my profile row for the rest of the transaction: one profile/photo change at a time per user. */
  async lock(tx: Tx, userId: string): Promise<void> {
    await tx.execute(sql`SELECT 1 FROM ${profiles} WHERE ${profiles.userId} = ${userId} FOR UPDATE`);
  }

  /** Drop `profile:{id}`, my lists (and any extra keys) after the change has committed. */
  invalidate(userId: string, ...extraKeys: string[]): Promise<void> {
    return this.redis.invalidate(profileKey(userId), myProfileKey(userId), viewerKey(userId), ...discoverKeys(userId), bestMatchKey(userId), ...extraKeys);
  }

  // ---------- my profile ----------

  /**
   * Everything the owner sees and edits: all fields, settings, photos, the ring. Cached in Redis
   * (`me:{id}`) and dropped by invalidate() on every change of mine; the TTL stays under the
   * signed-URL cache, so a cached page never holds a URL older than its own cache entry.
   */
  mine(userId: string) {
    return this.redis.getOrSet(myProfileKey(userId), MY_PROFILE_TTL, () => this.loadMine(userId));
  }

  private async loadMine(userId: string) {
    const [row] = await this.db
      .select({ p: profiles, email: users.email, verifiedAt: users.emailVerifiedAt, uni: universities })
      .from(profiles)
      .innerJoin(users, eq(users.id, profiles.userId))
      .leftJoin(universities, eq(universities.slug, profiles.universitySlug))
      .where(eq(profiles.userId, userId));
    if (!row) throw new NotFoundException('Profile not found.');
    const myPhotos = await this.photosOf(userId);
    const completion = profileCompletion({
      ...row.p,
      emailVerified: row.verifiedAt !== null,
      photoPositions: myPhotos.map((p) => p.position),
    });
    const urls = await this.signedUrls(myPhotos.map((p) => p.publicId), 'clear');
    const p = row.p;
    return {
      id: userId,
      email: row.email,
      name: p.name,
      dob: p.dob,
      age: ageOn(p.dob, dhakaToday()),
      gender: p.gender,
      phone: p.phone,
      whatsapp: p.whatsapp,
      instagram: p.instagram,
      telegram: p.telegram,
      snapchat: p.snapchat,
      university: row.uni ? { slug: row.uni.slug, name: row.uni.name, shortName: row.uni.shortName } : null,
      department: p.department,
      session: p.session,
      division: p.division,
      district: p.district,
      area: p.area,
      profession: p.profession,
      bio: p.bio,
      hobbies: p.hobbies,
      lifeThoughts: p.lifeThoughts,
      objectives: p.objectives,
      interestedIn: p.interestedIn,
      ageMin: p.ageMin,
      ageMax: p.ageMax,
      partnerPreferences: p.partnerPreferences,
      locationScope: p.locationScope,
      locationPriority: p.locationPriority,
      settings: {
        phoneVisibility: p.phoneVisibility,
        emailVisibility: p.emailVisibility,
        socialVisibility: p.socialVisibility,
        areaVisibility: p.areaVisibility,
        paused: p.pausedAt !== null,
        hideCampus: p.hideCampus,
      },
      photos: myPhotos.map((ph) => ({ id: ph.id, position: ph.position, ...urls.get(ph.publicId)! })),
      completion,
    };
  }

  async update(userId: string, body: UpdateProfileDto) {
    const dto = given(body);
    await this.db.transaction(async (tx) => {
      await this.lock(tx, userId);
      const [current] = await tx.select().from(profiles).where(eq(profiles.userId, userId));
      if (!current) throw new NotFoundException('Profile not found.');

      // A new (or cleared) division without a new district: the old district can't stay.
      const patch: typeof dto = { ...dto };
      if (dto.division !== undefined && dto.district === undefined && dto.division !== current.division) {
        patch.district = null;
      }

      // Rules that need the stored row too (the DTO only sees what was sent).
      const next = { ...current, ...patch };
      if (next.district && !next.division) {
        throw invalid('Pick a division before the district.', 'district_needs_division');
      }
      if (next.division && next.district && !isDistrictOf(next.division, next.district)) {
        throw invalid(`${next.district} is not a district of ${label(next.division)}.`, 'district_not_in_division');
      }
      if (next.ageMin > next.ageMax) {
        throw invalid('The youngest age must not be above the oldest.', 'age_range');
      }
      if (dto.session && !isSession(dto.session)) {
        throw invalid('Session years must follow each other, like 2021-22.', 'session');
      }
      if (Object.keys(patch).length > 0) {
        await tx.update(profiles).set(patch).where(eq(profiles.userId, userId));
      }
      await this.recompute(tx, userId);
    });
    await this.invalidate(userId);
    // Only fields that go into the best-match texts re-embed (the worker also skips unchanged text).
    if (EMBEDDED_FIELDS.some((f) => f in dto)) await this.embeddings.request(userId);
    this.logger.log(`profile updated ${userId}: ${Object.keys(dto).join(', ') || 'nothing'}`);
    return this.mine(userId);
  }

  async updateSettings(userId: string, body: UpdateSettingsDto) {
    const dto = given(body);
    const { paused, ...rest } = dto;
    const patch: PgUpdateSetSource<typeof profiles> = { ...rest, updatedAt: new Date() };
    if (paused !== undefined) {
      // Keep the first pause time when "pause" is sent twice.
      patch.pausedAt = paused ? sql`COALESCE(${profiles.pausedAt}, now())` : null;
    }
    await this.db.update(profiles).set(patch).where(eq(profiles.userId, userId));
    await this.invalidate(userId);
    this.logger.log(`settings updated ${userId}: ${Object.keys(dto).join(', ')}`);
    return this.mine(userId);
  }

  // ---------- others' profiles ----------

  /**
   * GET /users/:id: the public view for this viewer. 404 (never 403) when the viewer may not see
   * the profile at all, so nobody can tell a blocked or hidden account from a missing one.
   */
  async publicView(viewerId: string, targetId: string) {
    const model = await this.readModel(targetId);
    const relation = await this.relation(viewerId, targetId);
    if (!model || relation === 'blocked') throw new NotFoundException('This profile is not available.');
    if (relation !== 'self') {
      if (!model.visible || model.hidden) throw new NotFoundException('This profile is not available.');
      // Ghost mode hides you from strangers; your matches, and people you shot at, can still open you.
      if (model.paused && relation === 'stranger') throw new NotFoundException('This profile is not available.');
    }
    const mode = photoMode(model, relation);
    const urls = await this.signedUrls(model.photos.map((p) => p.publicId), mode);
    const [mine] =
      relation === 'self'
        ? []
        : await this.db
            .select({ x: sql`1` })
            .from(interests)
            .where(and(eq(interests.fromId, viewerId), eq(interests.toId, targetId)));
    // A match gets the chat's id, so the profile can open the conversation.
    let matchId: string | null = null;
    if (relation === 'match') {
      const [a, b] = viewerId < targetId ? [viewerId, targetId] : [targetId, viewerId];
      const [m] = await this.db
        .select({ id: matches.id })
        .from(matches)
        .where(and(eq(matches.userA, a), eq(matches.userB, b), isNull(matches.unmatchedAt)))
        .limit(1);
      matchId = m?.id ?? null;
    }
    return { relation, shot: Boolean(mine), matchId, profile: toPublicProfile(model, relation, urls, dhakaToday()) };
  }

  /**
   * self, match (an active match), admirer (they shot at me: I may open their profile without
   * shooting back first, D-025), blocked (either way) or stranger.
   */
  async relation(viewerId: string, targetId: string): Promise<Relation | 'blocked'> {
    if (viewerId === targetId) return 'self';
    const [a, b] = viewerId < targetId ? [viewerId, targetId] : [targetId, viewerId];
    const [blocked] = await this.db
      .select({ x: sql`1` })
      .from(blocks)
      .where(
        or(
          and(eq(blocks.blockerId, viewerId), eq(blocks.blockedId, targetId)),
          and(eq(blocks.blockerId, targetId), eq(blocks.blockedId, viewerId)),
        ),
      )
      .limit(1);
    if (blocked) return 'blocked';
    const [match] = await this.db
      .select({ id: matches.id })
      .from(matches)
      .where(and(eq(matches.userA, a), eq(matches.userB, b), isNull(matches.unmatchedAt)))
      .limit(1);
    if (match) return 'match';
    const [shot] = await this.db
      .select({ x: sql`1` })
      .from(interests)
      .where(and(eq(interests.fromId, targetId), eq(interests.toId, viewerId)))
      .limit(1);
    return shot ? 'admirer' : 'stranger';
  }

  /**
   * Name + profile-photo thumbnail for lists (matches, notifications), or null when nobody else may
   * see this user any more (deleted, suspended, hidden).
   */
  async miniCard(userId: string, relation: Relation) {
    const model = await this.readModel(userId);
    if (!model || !model.visible || model.hidden) return null;
    const mode = photoMode(model, relation);
    const first = model.photos.find((p) => p.position === 0);
    const urls = first ? await this.signedUrls([first.publicId], mode) : new Map<string, PhotoUrls>();
    return { id: userId, name: model.name, photoMode: mode, photo: first ? urls.get(first.publicId)!.thumb : null };
  }

  /** The cached `profile:{id}` read model (before the privacy filter, never sent as is). */
  readModel(userId: string): Promise<ProfileReadModel | null> {
    return this.redis.getOrSet(profileKey(userId), PROFILE_TTL, () => this.loadReadModel(userId));
  }

  private async loadReadModel(userId: string): Promise<ProfileReadModel | null> {
    const [row] = await this.db
      .select({ p: profiles, u: users, uni: universities })
      .from(profiles)
      .innerJoin(users, eq(users.id, profiles.userId))
      .leftJoin(universities, eq(universities.slug, profiles.universitySlug))
      .where(eq(profiles.userId, userId));
    if (!row) return null;
    const { p, u, uni } = row;
    const ph = await this.photosOf(userId);
    return {
      userId,
      name: p.name,
      dob: p.dob,
      gender: p.gender,
      email: u.email,
      emailVisibility: p.emailVisibility,
      phone: p.phone,
      phoneVisibility: p.phoneVisibility,
      socials: { whatsapp: p.whatsapp, instagram: p.instagram, telegram: p.telegram, snapchat: p.snapchat },
      socialVisibility: p.socialVisibility,
      university: uni ? { slug: uni.slug, name: uni.name, shortName: uni.shortName } : null,
      department: p.department,
      session: p.session,
      division: p.division,
      district: p.district,
      area: p.area,
      areaVisibility: p.areaVisibility,
      profession: p.profession,
      bio: p.bio,
      hobbies: p.hobbies,
      lifeThoughts: p.lifeThoughts,
      objectives: p.objectives,
      interestedIn: p.interestedIn,
      ageMin: p.ageMin,
      ageMax: p.ageMax,
      partnerPreferences: p.partnerPreferences,
      completion: p.completion,
      paused: p.pausedAt !== null,
      hidden: p.hiddenAt !== null,
      visible: u.deletedAt === null && u.emailVerifiedAt !== null && !isSuspended(u),
      photos: ph.map(({ id, publicId, position }) => ({ id, publicId, position })),
    };
  }

  // ---------- photos ----------

  /** My ready photos, profile photo first. */
  async photosOf(userId: string, tx: Tx = this.db) {
    return tx
      .select({ id: photos.id, position: photos.position, uploadId: photos.uploadId, createdAt: photos.createdAt, publicId: uploads.publicId })
      .from(photos)
      .innerJoin(uploads, eq(uploads.id, photos.uploadId))
      .where(eq(photos.userId, userId))
      .orderBy(asc(photos.position));
  }

  /** Signed thumb + full URLs for each photo, in clear or blurred mode, cached 50 min per variant. */
  async signedUrls(publicIds: string[], mode: PhotoMode): Promise<Map<string, PhotoUrls>> {
    const variants: [PhotoVariant, PhotoVariant] = mode === 'blurred' ? ['blurred', 'blurred'] : ['thumb', 'full'];
    const entries = await Promise.all(
      publicIds.map(async (id) => {
        const [thumb, full] = await Promise.all(
          variants.map((v) => this.redis.getOrSet(`purl:${id}:${v}`, PURL_TTL, async () => this.cloudinary.deliveryUrl(id, v))),
        );
        return [id, { thumb, full }] as const;
      }),
    );
    return new Map(entries);
  }

  // ---------- options for the forms ----------

  /** Static choices for the profile forms, so the web app never keeps its own copy of the 64 districts. */
  options() {
    return {
      divisions: DIVISIONS.map((key) => ({ key, label: label(key), districts: DISTRICTS[key] })),
      genders: gender.enumValues,
      objectives: objective.enumValues,
      visibilities: visibility.enumValues,
      locationScopes: locationScope.enumValues,
      locationPriorities: locationPriority.enumValues,
      hideCampus: hideCampus.enumValues,
    };
  }
}

/** Only the fields the client sent (DTO class fields exist as `undefined` otherwise). */
function given<T extends object>(dto: T): Partial<T> {
  return Object.fromEntries(Object.entries(dto).filter(([, v]) => v !== undefined)) as Partial<T>;
}
const invalid = (message: string, code: string) => new UnprocessableEntityException({ message, code });
const label = (key: string) => key.charAt(0).toUpperCase() + key.slice(1);
/** "2021-22": the second year follows the first. */
function isSession(s: string): boolean {
  const [y, yy] = s.split('-').map(Number);
  return (y + 1) % 100 === yy && y >= 1990 && y <= 2100;
}
