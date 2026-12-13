// The whole OnlyYou schema. Column names are camelCase here and snake_case in
// PostgreSQL (drizzle `casing: 'snake_case'`). See docs/system_design.md §5.
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  customType,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  vector,
} from 'drizzle-orm/pg-core';

/** Case-insensitive text (extension `citext`), so A@du.ac.bd and a@du.ac.bd are one email. */
const citext = customType<{ data: string }>({ dataType: () => 'citext' });

const tz = { withTimezone: true } as const;
const createdAt = () => timestamp(tz).notNull().defaultNow();
const userRef = () => uuid().notNull().references(() => users.id, { onDelete: 'cascade' });

// ---------- enums ----------
export const userRole = pgEnum('user_role', ['user', 'admin']);
export const userStatus = pgEnum('user_status', ['active', 'suspended']);
export const gender = pgEnum('gender', ['man', 'woman', 'nonbinary', 'prefer_not']);
export const objective = pgEnum('objective', ['long_term', 'casual', 'blind_date']);
export const visibility = pgEnum('visibility', ['only_me', 'matches', 'everyone']);
export const uploadKind = pgEnum('upload_kind', ['photo', 'pdf']);
export const uploadStatus = pgEnum('upload_status', ['pending', 'ready', 'deleted']);
export const jobStatus = pgEnum('job_status', ['queued', 'running', 'done', 'failed']);
export const notificationType = pgEnum('notification_type', [
  'interest',
  'match',
  'message',
  'ocr_done',
  'cupid_drop',
  'birthday',
  'system',
]);
export const reportReason = pgEnum('report_reason', [
  'fake_profile',
  'harassment',
  'inappropriate_photo',
  'spam',
  'underage',
  'other',
]);
export const reportStatus = pgEnum('report_status', ['open', 'dismissed', 'actioned']);
export const otpPurpose = pgEnum('otp_purpose', ['verify', 'reset']);
export const universityType = pgEnum('university_type', ['public', 'private']);
/** Keys match DIVISIONS in src/common/bangladesh.ts */
export const division = pgEnum('division', [
  'dhaka',
  'chattogram',
  'rajshahi',
  'khulna',
  'barishal',
  'sylhet',
  'rangpur',
  'mymensingh',
]);
/** Where my partner should live (D-022). */
export const locationScope = pgEnum('location_scope', [
  'anywhere',
  'same_division',
  'same_district',
  'same_university',
]);
/** must = hard filter (nobody outside it is shown); high = strongest score factor, others still shown. */
export const locationPriority = pgEnum('location_priority', ['must', 'high']);
/** "Hide my campus" (D-018): avoid people from my department or my whole university. */
export const hideCampus = pgEnum('hide_campus', ['off', 'my_department', 'my_university']);

// ---------- universities (D-006) ----------
/** Reference data, seeded by migration 0003. An email is accepted only if its domain is listed here. */
export const universities = pgTable(
  'universities',
  {
    /** short readable id, e.g. "du", "buet" */
    slug: text().primaryKey(),
    name: text().notNull().unique(),
    shortName: text().notNull(),
    /** email domains; subdomains match too (student.x.edu → x.edu) */
    domains: text().array().notNull(),
    type: universityType().notNull(),
    division: division().notNull(),
    district: text().notNull(),
    active: boolean().notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [
    check('universities_has_domain', sql`cardinality(${t.domains}) >= 1`),
    // `domains && ARRAY[...candidates]` uses this index.
    index('universities_domains_gin').using('gin', t.domains),
  ],
);

/** "My university isn't listed": admins review and add it. */
export const universityRequests = pgTable(
  'university_requests',
  {
    id: uuid().primaryKey().defaultRandom(),
    email: citext().notNull(),
    domain: text().notNull(),
    universityName: text().notNull(),
    status: reportStatus().notNull().default('open'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('university_requests_open_uq').on(t.domain).where(sql`${t.status} = 'open'`)],
);

// ---------- users and profiles ----------
export const users = pgTable('users', {
  id: uuid().primaryKey().defaultRandom(),
  email: citext().notNull().unique(),
  passwordHash: text().notNull(),
  role: userRole().notNull().default('user'),
  status: userStatus().notNull().default('active'),
  suspendedUntil: timestamp(tz),
  suspendReason: text(),
  emailVerifiedAt: timestamp(tz),
  deletedAt: timestamp(tz),
  createdAt: createdAt(),
  lastSeenAt: timestamp(tz),
});

export const profiles = pgTable(
  'profiles',
  {
    userId: uuid()
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    dob: date({ mode: 'string' }).notNull(),
    gender: gender(),
    phone: text(),
    phoneVisibility: visibility().notNull().default('only_me'),
    emailVisibility: visibility().notNull().default('only_me'),
    // Social handles (D-029): always shared with a mutual match, like phone and email.
    whatsapp: text(),
    instagram: text(),
    telegram: text(),
    snapchat: text(),
    socialVisibility: visibility().notNull().default('matches'),
    /** set from the email domain at sign-up (D-006); null only for the admin */
    universitySlug: text().references(() => universities.slug),
    department: text(),
    session: text(),
    // Address (D-022): division + district are shown to others, `area` only per its visibility.
    division: division(),
    district: text(),
    area: text(),
    areaVisibility: visibility().notNull().default('only_me'),
    profession: text(),
    bio: text(),
    hobbies: text().array().notNull().default(sql`'{}'::text[]`),
    lifeThoughts: text(),
    /** Zero to three of long_term, casual, blind_date: optional (D-030). */
    objectives: objective().array().notNull().default(sql`'{}'::objective[]`),
    interestedIn: gender().array().notNull().default(sql`'{}'::gender[]`),
    ageMin: smallint().notNull().default(18),
    ageMax: smallint().notNull().default(30),
    partnerPreferences: text(),
    /** Location is a priority preference (D-022): defaults to same division, high priority. */
    locationScope: locationScope().notNull().default('same_division'),
    locationPriority: locationPriority().notNull().default('high'),
    hideCampus: hideCampus().notNull().default('off'),
    completion: smallint().notNull().default(0),
    pausedAt: timestamp(tz),
    hiddenAt: timestamp(tz),
    createdAt: createdAt(),
    updatedAt: timestamp(tz).notNull().defaultNow(),
  },
  (t) => [
    check('profiles_age_min', sql`${t.ageMin} >= 18`),
    check('profiles_age_range', sql`${t.ageMin} <= ${t.ageMax} AND ${t.ageMax} <= 60`),
    check('profiles_completion', sql`${t.completion} BETWEEN 0 AND 100`),
    // 18+ is checked when the row is written (D-018 / spec §1).
    check('profiles_adult', sql`${t.dob} <= (CURRENT_DATE - INTERVAL '18 years')`),
    check('profiles_phone', sql`${t.phone} IS NULL OR ${t.phone} ~ '^01[3-9][0-9]{8}$'`),
    check('profiles_whatsapp', sql`${t.whatsapp} IS NULL OR ${t.whatsapp} ~ '^[+]?[0-9]{10,15}$'`),
    check('profiles_instagram', sql`${t.instagram} IS NULL OR ${t.instagram} ~ '^[A-Za-z0-9._]{1,30}$'`),
    check('profiles_telegram', sql`${t.telegram} IS NULL OR ${t.telegram} ~ '^[A-Za-z][A-Za-z0-9_]{4,31}$'`),
    check('profiles_snapchat', sql`${t.snapchat} IS NULL OR ${t.snapchat} ~ '^[A-Za-z][A-Za-z0-9._-]{2,14}$'`),
    check('profiles_hobbies', sql`cardinality(${t.hobbies}) <= 15`),
    check('profiles_objectives', sql`cardinality(${t.objectives}) <= 3`),
    // A district needs its division; the district spelling is checked in code (bangladesh.ts).
    check('profiles_district_needs_division', sql`${t.district} IS NULL OR ${t.division} IS NOT NULL`),
    check('profiles_area_len', sql`${t.area} IS NULL OR char_length(${t.area}) <= 120`),
    // "Near me" filter and location scoring.
    index('profiles_location_idx').on(t.division, t.district),
    index('profiles_university_idx').on(t.universitySlug),
    index('profiles_objectives_idx').using('gin', t.objectives),
    // Discover list (system_design.md §4.4): equality columns first, then the keyset order.
    index('profiles_discover_idx')
      .on(t.gender, t.createdAt.desc(), t.userId.desc())
      .where(sql`${t.completion} >= 60 AND ${t.hiddenAt} IS NULL AND ${t.pausedAt} IS NULL`),
  ],
);

// ---------- files ----------
export const uploads = pgTable(
  'uploads',
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: userRef(),
    kind: uploadKind().notNull(),
    publicId: text().notNull().unique(),
    status: uploadStatus().notNull().default('pending'),
    bytes: integer(),
    format: text(),
    createdAt: createdAt(),
    confirmedAt: timestamp(tz),
  },
  (t) => [index('uploads_pending_idx').on(t.createdAt).where(sql`${t.status} = 'pending'`)],
);

export const photos = pgTable(
  'photos',
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: userRef(),
    uploadId: uuid()
      .notNull()
      .unique()
      .references(() => uploads.id, { onDelete: 'cascade' }),
    /** 0 = profile photo, 1..4 = extra photos */
    position: smallint().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('photos_user_position_uq').on(t.userId, t.position),
    check('photos_position', sql`${t.position} BETWEEN 0 AND 4`),
  ],
);

export const pdfImports = pgTable(
  'pdf_imports',
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: userRef(),
    uploadId: uuid()
      .notNull()
      .references(() => uploads.id, { onDelete: 'cascade' }),
    status: jobStatus().notNull().default('queued'),
    method: text(), // 'text' | 'ocr'
    suggestions: jsonb(),
    error: text(),
    attempts: smallint().notNull().default(0),
    createdAt: createdAt(),
    finishedAt: timestamp(tz),
  },
  (t) => [index('pdf_imports_user_idx').on(t.userId, t.createdAt.desc())],
);

// ---------- best match (pgvector) ----------
export const profileEmbeddings = pgTable(
  'profile_embeddings',
  {
    userId: uuid()
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** who I am */
    selfVec: vector({ dimensions: 384 }).notNull(),
    /** what I want */
    seekVec: vector({ dimensions: 384 }).notNull(),
    model: text().notNull(),
    /** sha256 of the two texts: unchanged text is never embedded again */
    sourceHash: text().notNull(),
    updatedAt: timestamp(tz).notNull().defaultNow(),
  },
  (t) => [
    index('profile_embeddings_self_hnsw').using('hnsw', t.selfVec.op('vector_cosine_ops')),
    index('profile_embeddings_seek_hnsw').using('hnsw', t.seekVec.op('vector_cosine_ops')),
  ],
);

// ---------- shots, matches, chat ----------
export const interests = pgTable(
  'interests',
  {
    fromId: userRef(),
    toId: userRef(),
    createdAt: createdAt(),
    seenAt: timestamp(tz),
  },
  (t) => [
    primaryKey({ columns: [t.fromId, t.toId] }),
    index('interests_to_idx').on(t.toId, t.createdAt.desc()),
    check('interests_not_self', sql`${t.fromId} <> ${t.toId}`),
  ],
);

export const matches = pgTable(
  'matches',
  {
    id: uuid().primaryKey().defaultRandom(),
    /** user_a < user_b, so one pair has exactly one row */
    userA: userRef(),
    userB: userRef(),
    createdAt: createdAt(),
    unmatchedAt: timestamp(tz),
  },
  (t) => [
    uniqueIndex('matches_pair_uq').on(t.userA, t.userB),
    index('matches_user_b_idx').on(t.userB),
    check('matches_ordered', sql`${t.userA} < ${t.userB}`),
  ],
);

export const messages = pgTable(
  'messages',
  {
    id: bigint({ mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    matchId: uuid()
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    senderId: userRef(),
    /** chosen by the browser; a retried send with the same id is stored once */
    clientId: uuid().notNull(),
    body: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('messages_sender_client_uq').on(t.senderId, t.clientId),
    index('messages_match_idx').on(t.matchId, t.id.desc()),
    check('messages_body_len', sql`char_length(${t.body}) BETWEEN 1 AND 2000`),
  ],
);

export const matchReads = pgTable(
  'match_reads',
  {
    matchId: uuid()
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    userId: userRef(),
    lastReadId: bigint({ mode: 'number' }).notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.matchId, t.userId] })],
);

export const notifications = pgTable(
  'notifications',
  {
    id: bigint({ mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    userId: userRef(),
    type: notificationType().notNull(),
    actorId: uuid().references(() => users.id, { onDelete: 'set null' }),
    data: jsonb().notNull().default({}),
    readAt: timestamp(tz),
    createdAt: createdAt(),
  },
  (t) => [index('notifications_user_idx').on(t.userId, t.id.desc())],
);

export const blocks = pgTable(
  'blocks',
  {
    blockerId: userRef(),
    blockedId: userRef(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.blockerId, t.blockedId] }),
    index('blocks_blocked_idx').on(t.blockedId),
  ],
);

// ---------- safety and admin ----------
export const reports = pgTable(
  'reports',
  {
    id: uuid().primaryKey().defaultRandom(),
    reporterId: userRef(),
    reportedId: userRef(),
    messageId: bigint({ mode: 'number' }),
    /** a copy of the reported message: admins never read chats (D-018) */
    messageCopy: text(),
    reason: reportReason().notNull(),
    details: text(),
    status: reportStatus().notNull().default('open'),
    reviewedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    reviewedAt: timestamp(tz),
    resolution: text(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('reports_one_open_uq')
      .on(t.reporterId, t.reportedId)
      .where(sql`${t.status} = 'open'`),
    index('reports_reported_idx').on(t.reportedId, t.createdAt.desc()),
    index('reports_status_idx').on(t.status, t.createdAt.desc()),
  ],
);

/** Append-only: a trigger (migration 0002) rejects UPDATE and DELETE (D-015). */
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: bigint({ mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    actorId: uuid().references(() => users.id, { onDelete: 'set null' }),
    actorRole: text(),
    action: text().notNull(),
    targetType: text(),
    targetId: text(),
    data: jsonb().notNull().default({}),
    ip: text(),
    userAgent: text(),
    createdAt: createdAt(),
  },
  (t) => [
    index('audit_logs_created_idx').on(t.createdAt.desc()),
    index('audit_logs_actor_idx').on(t.actorId, t.createdAt.desc()),
    index('audit_logs_target_idx').on(t.targetType, t.targetId),
  ],
);

// ---------- auth ----------
export const emailOtps = pgTable(
  'email_otps',
  {
    id: uuid().primaryKey().defaultRandom(),
    email: citext().notNull(),
    purpose: otpPurpose().notNull(),
    codeHash: text().notNull(),
    attempts: smallint().notNull().default(0),
    expiresAt: timestamp(tz).notNull(),
    consumedAt: timestamp(tz),
    createdAt: createdAt(),
  },
  (t) => [index('email_otps_lookup_idx').on(t.email, t.purpose, t.createdAt.desc())],
);

export const refreshTokens = pgTable(
  'refresh_tokens',
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: userRef(),
    familyId: uuid().notNull(),
    tokenHash: text().notNull().unique(),
    expiresAt: timestamp(tz).notNull(),
    revokedAt: timestamp(tz),
    createdAt: createdAt(),
  },
  (t) => [index('refresh_tokens_family_idx').on(t.familyId)],
);

// ---------- scheduler and stats ----------
export const jobRuns = pgTable('job_runs', {
  id: uuid().primaryKey().defaultRandom(),
  job: text().notNull(),
  /** e.g. purge:2026-12-11; UNIQUE so a second run of the same work is skipped */
  runKey: text().notNull().unique(),
  status: jobStatus().notNull().default('running'),
  attempts: smallint().notNull().default(1),
  error: text(),
  startedAt: timestamp(tz).notNull().defaultNow(),
  finishedAt: timestamp(tz),
});

export const dailyStats = pgTable('daily_stats', {
  day: date({ mode: 'string' }).primaryKey(),
  users: integer().notNull().default(0),
  verified: integer().notNull().default(0),
  byGender: jsonb().notNull().default({}),
  byDepartment: jsonb().notNull().default({}),
  byObjective: jsonb().notNull().default({}),
  matches: integer().notNull().default(0),
  messages: integer().notNull().default(0),
  reports: integer().notNull().default(0),
  updatedAt: timestamp(tz).notNull().defaultNow(),
});

export type User = typeof users.$inferSelect;
export type Profile = typeof profiles.$inferSelect;
export type Gender = (typeof gender.enumValues)[number];
export type Objective = (typeof objective.enumValues)[number];
export type Visibility = (typeof visibility.enumValues)[number];
