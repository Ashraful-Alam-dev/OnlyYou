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

/** Case-insensitive text (extension `citext`), so A@sust.edu and a@sust.edu are one email. */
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
    department: text(),
    session: text(),
    profession: text(),
    bio: text(),
    hobbies: text().array().notNull().default(sql`'{}'::text[]`),
    lifeThoughts: text(),
    objective: objective(),
    interestedIn: gender().array().notNull().default(sql`'{}'::gender[]`),
    ageMin: smallint().notNull().default(18),
    ageMax: smallint().notNull().default(30),
    partnerPreferences: text(),
    hideDepartment: boolean().notNull().default(false),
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
    check('profiles_hobbies', sql`cardinality(${t.hobbies}) <= 15`),
    // Discover list (system_design.md §4.4): equality columns first, then the keyset order.
    index('profiles_discover_idx')
      .on(t.objective, t.gender, t.createdAt.desc(), t.userId.desc())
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
