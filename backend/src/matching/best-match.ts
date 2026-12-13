import { Body, Controller, HttpCode, Inject, Injectable, Logger, Module, Post, UseGuards } from '@nestjs/common';
import { IsBoolean, IsOptional } from 'class-validator';
import { eq, sql } from 'drizzle-orm';
import { AuthModule } from '../auth/auth.module';
import { Auth, MembersOnlyGuard, NotSuspendedGuard, VerifiedGuard } from '../auth/guards';
import type { AccessClaims } from '../auth/tokens';
import { RateLimitService } from '../common/rate-limit';
import type { Division } from '../common/bangladesh';
import { ageOn, dhakaToday } from '../common/dhaka-time';
import type { Db } from '../db/client';
import { DB } from '../db/database.module';
import { profileEmbeddings, type Objective, type Profile } from '../db/schema';
import { DiscoverModule } from '../discover/discover.module';
import { DiscoverService, listableFor, type Card, type Row } from '../discover/discover.service';
import { bestMatchKey } from '../discover/keys';
import { RedisService } from '../redis/redis.module';
import { profileToText } from './profile-text';
import { compatPercent, matchScore, reasons, verdict, type Side } from './score';

export type BestMatch = Card & { compat: number; reasons: string[]; verdict: string };
export type BestMatchResult = {
  items: BestMatch[];
  /** semantic = vectors + rerank; basic = no embedding for me yet, SQL terms only */
  mode: 'semantic' | 'basic';
  computedAt: string;
  /** served from the 30-minute cache (doesn't count against the 5 fresh searches an hour) */
  cached: boolean;
};

const TTL = 30 * 60;
const CANDIDATES = 200;
const TOP = 10;
/** Fresh searches (cache misses) per user per hour (system_design §9). */
const FRESH_PER_HOUR = 5;

type MatchRow = Row & {
  university_slug: string | null;
  uni_name: string | null;
  age_min: number;
  age_max: number;
  profession: string | null;
  life_thoughts: string | null;
  partner_preferences: string | null;
  seek_fit: number | null;
  self_fit: number | null;
};

/**
 * Find your best match (system_design §4.6): the discover hard filters + "objective compatible",
 * the 200 nearest by `their self ↔ my seeking` (HNSW), then a rerank with both directions,
 * location (the strongest non-vector term, D-022), objective, hobbies and age.
 */
@Injectable()
export class BestMatchService {
  private readonly logger = new Logger('BestMatch');

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly redis: RedisService,
    private readonly limits: RateLimitService,
    private readonly discover: DiscoverService,
  ) {}

  async find(userId: string, refresh = false): Promise<BestMatchResult> {
    const me = await this.discover.viewer(userId);
    if (refresh) await this.redis.invalidate(bestMatchKey(userId));
    let cached = true;
    const result = await this.redis.getOrSet(bestMatchKey(userId), TTL, async () => {
      cached = false;
      await this.limits.hit('bestmatch', userId, FRESH_PER_HOUR, 3600);
      return this.compute(me);
    });
    return { ...result, cached };
  }

  async compute(me: Profile): Promise<Omit<BestMatchResult, 'cached'>> {
    const started = Date.now();
    const today = dhakaToday();
    const [mine] = await this.db
      .select({ self: sql<string>`${profileEmbeddings.selfVec}::text`, seek: sql<string>`${profileEmbeddings.seekVec}::text` })
      .from(profileEmbeddings)
      .where(eq(profileEmbeddings.userId, me.userId));

    const rows = await this.candidates(me, today, mine);
    const mySide = side(me, ageOn(me.dob, today));
    const mySeek = profileToText({ ...me, university: null }).seek;

    const ranked = rows
      .map((r) => {
        const them = rowSide(r, today);
        const score = matchScore({ seekFit: num(r.seek_fit), selfFit: num(r.self_fit) }, mySide, them);
        const theirSelf = profileToText({
          department: r.department,
          university: r.uni_name,
          profession: r.profession,
          hobbies: r.hobbies,
          bio: r.bio,
          lifeThoughts: r.life_thoughts,
          objectives: r.objectives as Objective[],
          partnerPreferences: r.partner_preferences,
        }).self;
        return { r, score, reasons: reasons(mySide, them, { mySeek, theirSelf }) };
      })
      .sort((a, b) => b.score - a.score || a.r.user_id.localeCompare(b.r.user_id))
      .slice(0, TOP);

    const cards = await this.discover.cards(ranked.map((x) => x.r));
    const items = cards.map((card, i) => {
      const compat = compatPercent(ranked[i].score);
      return { ...card, compat, reasons: ranked[i].reasons, verdict: verdict(compat) };
    });
    const mode = mine ? 'semantic' : 'basic';
    this.logger.log(`best match ${me.userId}: ${rows.length} candidates → ${items.length} (${mode}) in ${Date.now() - started} ms`);
    return { items, mode, computedAt: new Date().toISOString() };
  }

  /**
   * Hard filters in SQL, then the nearest 200. pgvector 0.8 filters while it walks the HNSW graph
   * (`iterative_scan`), so strict filters still fill the list instead of leaving it short.
   */
  private async candidates(me: Profile, today: string, mine?: { self: string; seek: string }): Promise<MatchRow[]> {
    // Objective compatible (D-030): a shared choice, or either side open (none picked) or up for a blind date.
    const wants = sql`${`{${me.objectives.join(',')}}`}::objective[]`;
    const compatible = sql`(cardinality(p.objectives) = 0 OR cardinality(${wants}) = 0 OR p.objectives && ${wants}
      OR 'blind_date' = ANY(p.objectives) OR 'blind_date' = ANY(${wants}))`;
    const query = sql`
      SELECT p.user_id, p.name, p.dob, p.gender, uni.short_name AS uni, uni.name AS uni_name, p.university_slug,
             p.department, p.division, p.district, p.objectives::text[] AS objectives, p.hobbies, p.bio, p.profession, p.life_thoughts,
             p.partner_preferences, p.age_min, p.age_max, up.public_id, p.created_at::text AS created_at,
             (SELECT count(*) FROM photos x WHERE x.user_id = p.user_id) AS photo_count,
             EXISTS (SELECT 1 FROM interests i WHERE i.from_id = ${me.userId} AND i.to_id = p.user_id) AS shot,
             EXISTS (SELECT 1 FROM interests i WHERE i.from_id = p.user_id AND i.to_id = ${me.userId}) AS admirer,
             ${mine ? sql`1 - (e.self_vec <=> ${mine.seek}::vector) AS seek_fit, 1 - (e.seek_vec <=> ${mine.self}::vector) AS self_fit` : sql`NULL::float8 AS seek_fit, NULL::float8 AS self_fit`}
      FROM profiles p
      JOIN users u ON u.id = p.user_id
      JOIN photos ph ON ph.user_id = p.user_id AND ph.position = 0
      JOIN uploads up ON up.id = ph.upload_id
      LEFT JOIN universities uni ON uni.slug = p.university_slug
      ${mine ? sql`JOIN profile_embeddings e ON e.user_id = p.user_id` : sql``}
      WHERE ${compatible}
        AND ${listableFor(me, today)}
      ORDER BY ${mine ? sql`e.self_vec <=> ${mine.seek}::vector` : sql`p.created_at DESC, p.user_id DESC`}
      LIMIT ${CANDIDATES}
    `;
    if (!mine) return (await this.db.execute<MatchRow>(query)).rows;
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL hnsw.ef_search = ${sql.raw(String(CANDIDATES))}`);
      await tx.execute(sql`SET LOCAL hnsw.iterative_scan = relaxed_order`);
      return (await tx.execute<MatchRow>(query)).rows;
    });
  }
}

function side(p: Profile, age: number): Side {
  return {
    age,
    ageMin: p.ageMin,
    ageMax: p.ageMax,
    objectives: p.objectives,
    hobbies: p.hobbies,
    division: p.division,
    district: p.district,
    universitySlug: p.universitySlug,
    department: p.department,
  };
}

function rowSide(r: MatchRow, today: string): Side {
  return {
    age: ageOn(r.dob, today),
    ageMin: r.age_min,
    ageMax: r.age_max,
    objectives: r.objectives as Objective[],
    hobbies: r.hobbies,
    division: r.division as Division | null,
    district: r.district,
    universitySlug: r.university_slug,
    department: r.department,
  };
}

/** pg returns float8 as a number, but be safe with strings. */
const num = (x: number | string | null) => (x === null ? null : Number(x));

class BestMatchDto {
  /** true = skip the cache (counts as a fresh search) */
  @IsOptional() @IsBoolean() refresh?: boolean;
}

/** /api/match/best */
@Controller('match')
@UseGuards(MembersOnlyGuard, VerifiedGuard, NotSuspendedGuard)
export class BestMatchController {
  constructor(private readonly best: BestMatchService) {}

  @Post('best')
  @HttpCode(200)
  find(@Auth() auth: AccessClaims, @Body() dto: BestMatchDto) {
    return this.best.find(auth.sub, dto.refresh === true);
  }
}

@Module({
  imports: [AuthModule, DiscoverModule],
  controllers: [BestMatchController],
  providers: [BestMatchService],
})
export class MatchingModule {}
