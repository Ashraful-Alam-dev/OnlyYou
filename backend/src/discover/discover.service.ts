import { BadRequestException, Inject, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { eq, sql, SQL } from 'drizzle-orm';
import { ageOn, dhakaToday } from '../common/dhaka-time';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { objective as objectiveEnum, profiles, type Objective, type Profile } from '../db/schema';
import { RedisService } from '../redis/redis.service';
import { ProfilesService } from '../profiles/profiles.service';
import type { PhotoMode } from '../profiles/public-profile';
import { decodeCursor, encodeCursor } from './cursor';
import { viewerKey } from './keys';
export { discoverKeys } from './keys';

export type Near = 'district' | 'division' | 'university';
export const NEAR_VALUES: Near[] = ['district', 'division', 'university'];

/** One discover card: only fields any verified stranger may see (never phone, email, area). */
export type Card = {
  id: string;
  name: string;
  age: number;
  gender: string | null;
  university: string | null;
  department: string | null;
  division: string | null;
  district: string | null;
  objectives: string[];
  hobbies: string[];
  bio: string | null;
  photoMode: PhotoMode;
  photo: string;
  /** how many photos they have (the card shows the first) */
  photoCount: number;
  /** I already shot my shot at them */
  shot: boolean;
  /** they shot at me (D-025) */
  admirer: boolean;
};

export type DiscoverPage = { items: Card[]; nextCursor: string | null; nearYou: Card[] };

/** Discover list and best match only show profiles at least this full. */
export const MIN_COMPLETION = 60;

/** Blind-date photos stay blurred: anyone who picked blind date, everywhere (D-018, D-030). */
export const isBlind = (objectives: readonly string[]) => objectives.includes('blind_date');

/**
 * Who shows in an objective tab (D-030): everyone who picked it; people who picked nothing are open
 * to long term and casual, but not to blind date (that tab needs the blur they never chose).
 */
const inTab = (o: Objective) =>
  sql`(${o}::objective = ANY(p.objectives) OR (cardinality(p.objectives) = 0 AND ${o}::objective <> 'blind_date'))`;

/** One thing a profile still needs before discover and best match open; `section` is its /me/edit anchor. */
export type Missing = { field: 'gender' | 'interestedIn' | 'photo' | 'completion'; section: string; message: string };
const FIRST_PAGE_TTL = 60;
const VIEWER_TTL = 5 * 60;
const NEAR_YOU_LIMIT = 10;


export type Row = {
  user_id: string;
  name: string;
  dob: string;
  gender: string | null;
  uni: string | null;
  department: string | null;
  division: string | null;
  district: string | null;
  objectives: string[];
  hobbies: string[];
  bio: string | null;
  public_id: string;
  photo_count?: string | number;
  created_at: string;
  shot: boolean;
  admirer: boolean;
};

@Injectable()
export class DiscoverService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly redis: RedisService,
    private readonly profiles: ProfilesService,
  ) {}

  /** My profile, if it may browse and shoot: the same bar as being listed (gender, wants, 60%). */
  async viewer(userId: string): Promise<Profile> {
    // Cached (`viewer:{id}`): every discover page, shot and best-match call starts here. Any
    // profile or photo change of mine drops it (ProfilesService.invalidate).
    const cached = await this.redis.getOrSet(viewerKey(userId), VIEWER_TTL, async () => {
      const [row] = await this.db.select().from(profiles).where(eq(profiles.userId, userId));
      if (!row) return null;
      const photo = (await this.db.execute(sql`SELECT 1 FROM photos WHERE user_id = ${userId}::uuid AND position = 0`)).rows.length > 0;
      return { me: row, hasPhoto: photo };
    });
    if (!cached) throw new NotFoundException('Profile not found.');
    const { hasPhoto } = cached;
    // JSON turns timestamps into strings: bring them back to Dates.
    const me: Profile = {
      ...cached.me,
      pausedAt: cached.me.pausedAt ? new Date(cached.me.pausedAt) : null,
      hiddenAt: cached.me.hiddenAt ? new Date(cached.me.hiddenAt) : null,
      createdAt: new Date(cached.me.createdAt),
      updatedAt: new Date(cached.me.updatedAt),
    };
    const missing: Missing[] = [];
    if (!me.gender) missing.push({ field: 'gender', section: 'identity', message: "You haven't picked your gender." });
    if (me.interestedIn.length === 0) missing.push({ field: 'interestedIn', section: 'wants', message: "You haven't chosen who you're interested in." });
    if (!hasPhoto) missing.push({ field: 'photo', section: 'photos', message: "You don't have a profile photo yet." });
    if (me.completion < MIN_COMPLETION) {
      missing.push({ field: 'completion', section: 'about', message: `Your profile is ${me.completion}% complete. It needs ${MIN_COMPLETION}%.` });
    }
    if (missing.length) {
      throw new UnprocessableEntityException({
        message: missing.map((m) => m.message).join(' '),
        code: 'profile_incomplete',
        missing,
      });
    }
    return me;
  }

  async page(userId: string, opts: { objective?: string; cursor?: string; limit?: number; near?: string }): Promise<DiscoverPage> {
    const me = await this.viewer(userId);
    const objective = (opts.objective ?? me.objectives[0] ?? 'long_term') as Objective;
    if (!objectiveEnum.enumValues.includes(objective)) throw new BadRequestException('Unknown objective.');
    if (opts.near !== undefined && !NEAR_VALUES.includes(opts.near as Near)) throw new BadRequestException('Unknown near filter.');
    const cursor = decodeCursor(opts.cursor);
    if (opts.cursor && !cursor) throw new BadRequestException('That page link has expired. Pull to refresh.');
    const limit = Math.min(Math.max(Math.trunc(opts.limit ?? 20) || 20, 1), 50);
    const near = opts.near as Near | undefined;

    const load = async (): Promise<DiscoverPage> => {
      const rows = await this.query(me, objective, { cursor, limit: limit + 1, extra: near ? nearFilter(near, me) : undefined });
      const more = rows.length > limit;
      const items = more ? rows.slice(0, limit) : rows;
      const last = items[items.length - 1];
      // "Near you" row (D-022): only with `high` priority (with `must` the whole list is already near).
      let nearRows: Row[] = [];
      if (!cursor && !near && me.locationPriority === 'high' && me.locationScope !== 'anywhere') {
        nearRows = await this.query(me, objective, { limit: NEAR_YOU_LIMIT, extra: inScope(me.locationScope, me) });
      }
      return {
        items: await this.cards(items),
        nextCursor: more ? encodeCursor({ c: last.created_at, i: last.user_id }) : null,
        nearYou: await this.cards(nearRows),
      };
    };
    // The first page is cached briefly, so coming back from a profile is instant (§6).
    if (!cursor && !near && limit === 20) {
      return this.redis.getOrSet(`discover:${userId}:${objective}:first`, FIRST_PAGE_TTL, load);
    }
    return load();
  }

  /** The discover query of system_design.md §4.4, both ways for every preference. */
  private async query(
    me: Profile,
    objective: Objective,
    { cursor, limit, extra }: { cursor?: { c: string; i: string } | null; limit: number; extra?: SQL },
  ): Promise<Row[]> {
    const today = dhakaToday();
    const res = await this.db.execute<Row>(sql`
      SELECT p.user_id, p.name, p.dob, p.gender, uni.short_name AS uni, p.department, p.division, p.district,
             p.objectives::text[] AS objectives, p.hobbies, p.bio, up.public_id, p.created_at::text AS created_at,
             (SELECT count(*) FROM photos x WHERE x.user_id = p.user_id) AS photo_count,
             EXISTS (SELECT 1 FROM interests i WHERE i.from_id = ${me.userId} AND i.to_id = p.user_id) AS shot,
             EXISTS (SELECT 1 FROM interests i WHERE i.from_id = p.user_id AND i.to_id = ${me.userId}) AS admirer
      FROM profiles p
      JOIN users u ON u.id = p.user_id
      JOIN photos ph ON ph.user_id = p.user_id AND ph.position = 0
      JOIN uploads up ON up.id = ph.upload_id
      LEFT JOIN universities uni ON uni.slug = p.university_slug
      WHERE ${inTab(objective)}
        AND ${listableFor(me, today)}
        ${extra ? sql`AND ${extra}` : sql``}
        ${cursor ? sql`AND (p.created_at, p.user_id) < (${cursor.c}::timestamptz, ${cursor.i}::uuid)` : sql``}
      ORDER BY p.created_at DESC, p.user_id DESC
      LIMIT ${limit}
    `);
    return res.rows;
  }

  /** Rows → cards with signed (blurred for blind dates) thumbnails. */
  async cards(rows: Row[]): Promise<Card[]> {
    const today = dhakaToday();
    const clear = await this.profiles.signedUrls(rows.filter((r) => !isBlind(r.objectives)).map((r) => r.public_id), 'clear');
    const blurred = await this.profiles.signedUrls(rows.filter((r) => isBlind(r.objectives)).map((r) => r.public_id), 'blurred');
    return rows.map((r) => {
      const mode: PhotoMode = isBlind(r.objectives) ? 'blurred' : 'clear';
      return {
        id: r.user_id,
        name: r.name,
        age: ageOn(r.dob, today),
        gender: r.gender,
        university: r.uni,
        department: r.department,
        division: r.division,
        district: r.district,
        objectives: r.objectives,
        hobbies: r.hobbies.slice(0, 3),
        bio: r.bio && r.bio.length > 140 ? `${r.bio.slice(0, 137)}…` : r.bio,
        photoMode: mode,
        photo: (mode === 'blurred' ? blurred : clear).get(r.public_id)!.thumb,
        photoCount: Number(r.photo_count ?? 1),
        shot: r.shot,
        admirer: r.admirer,
      };
    });
  }
}

/**
 * Everyone `p` that `me` may be shown, both ways (system_design §4.4): gender, age, completion,
 * paused/hidden, location `must`, hide my campus, account state and blocks. Discover adds the
 * objective tab; best match adds "objective compatible". Needs `profiles p` and `users u`.
 */
export function listableFor(me: Profile, today: string): SQL {
  const myAge = ageOn(me.dob, today);
  return sql`(
    p.gender = ANY(${pgArray(me.interestedIn)}::gender[])
    AND ${me.gender}::gender = ANY(p.interested_in)
    AND p.dob > ${today}::date - make_interval(years => ${me.ageMax + 1})
    AND p.dob <= ${today}::date - make_interval(years => ${me.ageMin})
    AND ${myAge} BETWEEN p.age_min AND p.age_max
    AND p.completion >= ${MIN_COMPLETION} AND p.paused_at IS NULL AND p.hidden_at IS NULL
    AND (${me.locationPriority} <> 'must' OR ${inScope(me.locationScope, me)})
    AND (p.location_priority <> 'must' OR ${theirScopeHasMe(me)})
    AND NOT (${campusClash(me.hideCampus, me)})
    AND NOT ((
      (p.hide_campus = 'my_university' AND p.university_slug = ${me.universitySlug})
      OR (p.hide_campus = 'my_department' AND p.university_slug = ${me.universitySlug}
          AND lower(p.department) = lower(${me.department}))
    ) IS TRUE)
    AND u.status = 'active' AND u.deleted_at IS NULL AND u.email_verified_at IS NOT NULL
    AND p.user_id <> ${me.userId}
    AND NOT EXISTS (
      SELECT 1 FROM blocks b
      WHERE (b.blocker_id = ${me.userId} AND b.blocked_id = p.user_id)
         OR (b.blocker_id = p.user_id AND b.blocked_id = ${me.userId})
    )
  )`;
}

/** A JS array as ONE text parameter (drizzle would spread it into a list). Enum values only. */
const pgArray = (values: string[]) => `{${values.join(',')}}`;

// ---------- SQL pieces (each one is TRUE/FALSE, never NULL, so NOT and OR behave) ----------

/** Is profile `p` inside MY location scope? */
function inScope(scope: Profile['locationScope'], me: Profile): SQL {
  switch (scope) {
    case 'anywhere':
      return sql`TRUE`;
    case 'same_division':
      return sql`(p.division IS NOT NULL AND p.division = ${me.division}::division) IS TRUE`;
    case 'same_district':
      return sql`(p.district IS NOT NULL AND p.district = ${me.district}) IS TRUE`;
    case 'same_university':
      return sql`(p.university_slug IS NOT NULL AND p.university_slug = ${me.universitySlug}) IS TRUE`;
  }
}

/** Am I inside THEIR location scope? */
function theirScopeHasMe(me: Profile): SQL {
  return sql`(CASE p.location_scope
    WHEN 'anywhere' THEN TRUE
    WHEN 'same_division' THEN p.division = ${me.division}::division
    WHEN 'same_district' THEN p.district = ${me.district}
    WHEN 'same_university' THEN p.university_slug = ${me.universitySlug}
  END) IS TRUE`;
}

/** My "hide my campus" setting (D-018) applied to `p`. */
function campusClash(mode: Profile['hideCampus'], me: Profile): SQL {
  if (mode === 'off' || !me.universitySlug) return sql`FALSE`;
  if (mode === 'my_university') return sql`(p.university_slug = ${me.universitySlug}) IS TRUE`;
  if (!me.department) return sql`FALSE`;
  return sql`(p.university_slug = ${me.universitySlug} AND lower(p.department) = lower(${me.department})) IS TRUE`;
}

/** The "Near me" chip. */
function nearFilter(near: Near, me: Profile): SQL {
  if (near === 'district') return inScope('same_district', me);
  if (near === 'division') return inScope('same_division', me);
  return inScope('same_university', me);
}
