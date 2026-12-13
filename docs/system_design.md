# OnlyYou: system design

Short enough to read in 15 minutes. Status: C1 (foundation) and C2 (auth) are built; the rest is design. Built parts point at the code or test that proves them.

## 1. The app in one paragraph
A dating app for university students across Bangladesh. Students sign up with a verified university email (its domain must belong to a university in the `universities` table), add their address (division and district; location is a priority preference), fill in a profile (a ring shows how complete it is, a PDF can pre-fill it through OCR), upload 1 + 4 private photos, browse people by objective (long term · casual · blind date), shoot a shot with a double click, and chat in real time when the shot is mutual. A semantic "best match" search compares what each person wants with who the other person is. Reports, suspensions, soft deletes and an audit log keep it safe. Only Node.js runs locally; PostgreSQL (Neon + pgvector), Redis (Redis Cloud) and files (Cloudinary, private) are hosted.

## 2. Architecture

```mermaid
flowchart LR
  B[Browser] -->|HTTPS, httpOnly cookies| W[web: Next.js]
  W -->|REST proxy /api/*| A[api: NestJS main.ts]
  B -->|WebSocket + 60 s ticket| A
  B -->|signed upload, direct| C[(Cloudinary: private photos + PDFs)]
  A -->|SQL| P[(Neon PostgreSQL + pgvector: source of truth)]
  A -->|cache, rate limits, presence, Socket.IO adapter, add jobs| R[(Redis Cloud)]
  WK[worker: NestJS worker.ts + cron] -->|take jobs| R
  WK -->|SQL| P
  WK -->|download PDF / page images| C
  WK -->|HTTPS API| M[Brevo email API]
  WK -->|realtime notifications via redis-emitter| R
```

**Three processes:** `web` (Next.js), `api` (HTTP + WebSocket), `worker` (BullMQ processors + cron, no HTTP). OCR and embeddings are CPU-heavy, so they never run in the api.

| Data | Source of truth | Others may |
|---|---|---|
| Users, profiles, photos meta, interests, matches, messages, reports, audit | PostgreSQL | api reads/writes; worker writes embeddings, OCR results, stats |
| Profile vectors | PostgreSQL (`profile_embeddings`) | rebuilt any time from profiles |
| Photo and PDF files | Cloudinary (`type: authenticated`) | api signs, worker downloads |
| Cache (profiles, best match, signed URLs, admin stats) | Redis, with TTL | lost → recomputed from PostgreSQL |
| Rate-limit counters, daily shot counter, presence, unread counts | Redis | lost → counters reset (accepted) |
| Queued jobs | Redis (BullMQ) | rebuilt from PostgreSQL rows on worker start |

## 3. Modules (backend)

```
backend/src/
  main.ts                 api entry (HTTP + WebSocket)
  worker.ts               worker entry (no HTTP)
  config/                 env validation
  db/                     drizzle client, schema.ts, seed.ts
  common/                 guards (auth, verified, not-suspended, roles), rate-limit, cursor, pipes
  redis/                  redis client + cache helpers (getOrSet, del by tag)
  auth/                   signup, OTP, login, refresh, logout, forgot password
  mail/                   Brevo API client + templates (worker sends)
  users/                  public profile view, privacy rules
  profiles/               me/profile, completion, profileToText
  uploads/                sign, confirm, signed delivery URLs (Cloudinary)
  ocr/                    pdf_imports, OCR processor, field extractor
  discover/               discover list query
  interests/              shots, matches, unmatch
  blocks/
  notifications/          table + realtime fan-out
  matching/               embeddings processor, best-match query + rerank
  chat/                   gateway, messages, tickets, presence
  reports/
  admin/                  stats, users (suspend, soft delete), reports queue
  audit/                  AuditService (append-only)
  scheduler/              cron → add jobs; job_runs
  health/
```

```
frontend/app/
  (auth)/signup, verify, login, forgot
  onboarding/              profile ring wizard
  discover/                tabs + infinite list
  u/[id]/                  full profile
  match/                   best match + loading radar
  chat/, chat/[matchId]/
  notifications/
  me/edit/, me/settings/   privacy, pause profile, delete account
  admin/                   dashboard, users, reports, audit
```

## 4. Flows

### 4.1 Sign up and verify
```mermaid
sequenceDiagram
  actor U as Student
  participant A as api
  participant P as PostgreSQL
  participant R as Redis
  participant M as Brevo
  U->>A: POST /auth/signup {name, email, dob, phone?, password}
  A->>R: rate limit (ip, email)
  A->>P: university for the email domain? (universities.domains && candidates, GIN index)
  A->>A: age ≥ 18, phone format (no university → 422 + "request my university")
  A->>P: INSERT users (unverified) + profiles (university_slug), INSERT email_otps (hash)
  A->>M: send OTP email (Brevo API, direct call in C2; worker queue from C3)
  A-->>U: 201 → /verify
  M->>U: email with 6-digit code
  U->>A: POST /auth/verify-email {email, code}
  A->>P: compare hash, attempts < 5, not expired → email_verified_at = now()
  A-->>U: cookies set → /onboarding (profile ring)
```
Unverified accounts older than 48 h are purged by the scheduler, so a typo'd email can be used again.

**Sessions (C2, D-020).** Code: `src/auth/` (`sessions.service.ts`, `otp.service.ts`, `guards.ts`, `cookies.ts`), `src/common/rate-limit.ts`, `src/common/csrf.ts`; proof: `test/auth.e2e-spec.ts`.
```mermaid
sequenceDiagram
  actor B as Browser
  participant W as web (Next.js)
  participant A as api
  participant P as PostgreSQL
  participant R as Redis
  B->>W: GET /discover (oy_at expired, so not sent)
  W-->>B: 303 → /api/auth/renew?next=/discover
  B->>W: GET /api/auth/renew (oy_rt sent: Path=/api/auth)
  W->>A: POST /api/auth/refresh (cookie)
  A->>P: SELECT token FOR UPDATE → revoke it, INSERT next (same family)
  A-->>W: Set-Cookie oy_at (15 min), oy_rt (7 days)
  W-->>B: 303 → /discover + the new cookies
  Note over A,R: logout / logout-all / reset → revoke family rows + SET revoked-sid:{sid} EX 900
```
Client fetches use the same refresh through `lib/client-api.ts` (401 → `POST /api/auth/refresh` → retry once).

**University lookup (D-006):** `domainCandidates("a@cse.student.x.ac.bd")` = `[cse.student.x.ac.bd, student.x.ac.bd, x.ac.bd, ac.bd]`; the query finds universities whose `domains` overlap that list and keeps the longest match. A bare suffix like `ac.bd` is never listed, so it never matches. Code: `src/universities/university-lookup.ts`, proof: `test/universities.e2e-spec.ts`.

### 4.2 Signed private upload (photo or PDF)
```mermaid
sequenceDiagram
  actor U as Browser
  participant A as api
  participant C as Cloudinary
  participant P as PostgreSQL
  U->>A: POST /uploads/sign {kind: photo|pdf, position?}
  A->>P: INSERT uploads (pending, random public_id)
  A-->>U: {cloudName, apiKey, timestamp, signature, public_id, folder, type: authenticated, allowed_formats}
  U->>C: POST /v1_1/<cloud>/auto/upload (file goes directly, never through the api)
  C-->>U: {public_id, version, signature, bytes, format}
  U->>A: POST /uploads/confirm {public_id, version, signature}
  A->>A: verify Cloudinary response signature (api_sign_request)
  A->>C: Admin API resource(public_id) → bytes ≤ 5 MB, format allowed, pages ≤ 3
  A->>P: uploads → ready; photos row (or pdf_imports + ocr job)
  A-->>U: 200 {id, urls: thumb, full}
```
- **Private:** `type: authenticated` means every delivery URL must be signed; the signature covers the public_id **and** the transformation, so nobody can turn a blurred blind-date URL into the clear photo, or guess another user's photo.
- Orphans (signed but never confirmed) are deleted by the hourly cleanup job.
- Signed URLs are cached in Redis (`purl:{public_id}:{variant}`, 50 min).

**As built (C2):**
- Routes: `POST /uploads/sign {kind: photo}` (409 at 5 photos, 20 signs/hour), `POST /uploads/confirm {publicId, version, signature}`, `PUT /me/photos/order {ids}`, `DELETE /me/photos/:id`. PDFs are signed from C3.
- Confirm order: own pending upload → Cloudinary response signature (constant-time) → Admin API `resource` (`type` must be `authenticated`, format jpg/png/webp, ≤ 5 MB; otherwise the file is destroyed and the upload marked `deleted`) → one transaction that locks the user's profile row, takes the lowest free position (409 if none), marks the upload `ready`, inserts the photo and recomputes the ring → `profile:{id}` dropped. A repeated confirm returns the same photo.
- Reorder and delete rewrite the user's photo rows (delete + insert, same ids) in one locked transaction, because a plain UNIQUE (user_id, position) index is checked row by row. Delete then destroys the file and drops `purl:*` keys.
- Variants: `thumb` (300×300 face crop), `full` (≤ 1080 px), `blurred` (`e_blur:2000`, used for both slots of a blind-date profile seen by anyone but the owner).
- Profiles: `GET/PATCH /me/profile`, `PATCH /me/settings`, `GET /users/:id` → `{relation: self|match|admirer|stranger, profile}` from `toPublicProfile()` (src/profiles/public-profile.ts), `GET /profiles/options` (public: divisions, districts, enums).

### 4.3 PDF autofill (OCR)
```mermaid
sequenceDiagram
  participant A as api
  participant P as PostgreSQL
  participant R as Redis (BullMQ)
  participant WK as worker
  participant C as Cloudinary
  A->>P: INSERT pdf_imports (queued)
  A->>R: add ocr job, jobId = pdf-<id>
  WK->>R: take job
  WK->>P: status running
  WK->>C: download PDF (signed API download link)
  WK->>WK: unpdf → text layer
  alt text < 50 chars (scanned)
    loop page 1..3
      WK->>C: signed URL with pg_N, f_png, w_2000
      WK->>WK: tesseract.js (eng+ben)
    end
  end
  WK->>WK: extractFields(text) → {name, email, phone, dob, department, profession, hobbies, bio} + confidence
  WK->>P: pdf_imports.suggestions, status done
  WK->>R: emit notification:new (redis-emitter)
```
**As built (C3 part A):** `POST /uploads/sign {kind: pdf}` (10/day) → `POST /uploads/confirm` returns the import → `GET /me/imports/:id` (poll) → the user ticks fields → `PATCH /me/profile`, and `POST /me/photos/from-import/:id` for the CV face. The worker reads at most 3 pages, copies a face crop of page 1 to a new private image (kept only if Cloudinary finds a face), then deletes the PDF. Failed last try → `failed` + PDF deleted. A reconciler re-queues lost jobs at start-up and every 5 min (D-026).

The user reviews suggestions; only accepted fields go to the profile (`PATCH /me/profile`). The extractor is plain regex + labelled sections (`Name:`, `Hobbies:`, `Skills:`, …); an optional LLM step is in D-010.

### 4.4 Discover list (cursor pagination)
```sql
SELECT p.user_id, p.name, p.dob, p.department, p.objective, ph.public_id
FROM profiles p
JOIN users u ON u.id = p.user_id
LEFT JOIN photos ph ON ph.user_id = p.user_id AND ph.position = 0
WHERE p.objective   = $objective
  AND p.gender      = ANY($me.interested_in)       -- they are what I want
  AND $me.gender    = ANY(p.interested_in)         -- I am what they want
  AND p.dob BETWEEN $dobFrom AND $dobTo            -- my age range, sargable on dob
  AND $myAge BETWEEN p.age_min AND p.age_max       -- their age range
  AND p.completion >= 60 AND p.paused_at IS NULL AND p.hidden_at IS NULL
  -- location (D-022): applied as a filter only when the priority is 'must', both ways
  AND ($me.location_priority <> 'must' OR inScope($me.location_scope, $me, p))
  AND (p.location_priority   <> 'must' OR inScope(p.location_scope, p, $me))
  -- hide my campus (both ways)
  AND NOT ($me.hide_campus = 'my_university' AND p.university_slug = $me.university_slug)
  AND NOT ($me.hide_campus = 'my_department' AND p.university_slug = $me.university_slug AND p.department = $me.department)
  AND NOT (p.hide_campus = 'my_university' AND p.university_slug = $me.university_slug)
  AND NOT (p.hide_campus = 'my_department' AND p.university_slug = $me.university_slug AND p.department = $me.department)
  AND u.status = 'active' AND u.deleted_at IS NULL AND u.email_verified_at IS NOT NULL
  AND p.user_id <> $me
  AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id=$me AND b.blocked_id=p.user_id) OR (b.blocker_id=p.user_id AND b.blocked_id=$me))
  AND ($cursor IS NULL OR (p.created_at, p.user_id) < ($cursorCreatedAt, $cursorId))
ORDER BY p.created_at DESC, p.user_id DESC
LIMIT 21;   -- 21st row only tells us there is a next page
```
- `inScope(scope, a, b)` is plain SQL: `anywhere` → true, `same_division` → `a.division = b.division`, `same_district` → `a.district = b.district`, `same_university` → `a.university_slug = b.university_slug`.
- **Near you row:** with `high` priority, the first screen runs the same query with the scope as an extra filter ("Near you"), then the normal list below it; index `profiles (division, district)`.
- **Why keyset, not OFFSET:** new sign-ups while scrolling would shift OFFSET pages (duplicates / gaps) and OFFSET gets slower with depth.
- **Cursor:** `base64url({"c": created_at, "i": user_id})`, opaque to the client.
- **Index:** `profiles (objective, gender, created_at DESC, user_id DESC) WHERE completion >= 60 AND hidden_at IS NULL AND paused_at IS NULL`.
- **Click vs double click:** the card waits 250 ms after a click; a second click inside that window cancels the "open profile" and sends a shot. Double tap on mobile uses the same timer. The ❤️ button is the accessible path.

### 4.5 Shot → match
```mermaid
sequenceDiagram
  actor X as User X
  participant A as api
  participant R as Redis
  participant P as PostgreSQL
  X->>A: POST /interests/Y
  A->>R: INCR shots:X:2026-12-11 (EXPIRE at Dhaka midnight) → > 20 ⇒ 429
  A->>P: BEGIN
  A->>P: pg_advisory_xact_lock(pair key of X,Y)
  A->>P: INSERT interests (X,Y) ON CONFLICT DO NOTHING RETURNING
  A->>P: SELECT 1 FROM interests WHERE from=Y AND to=X
  alt mutual
    A->>P: INSERT matches (least(X,Y), greatest(X,Y)) ON CONFLICT DO NOTHING
    A->>P: INSERT notifications (match) for X and Y
  else not yet
    A->>P: INSERT notifications (interest, actor = X) for Y
  end
  A->>P: COMMIT
  A->>R: publish notification:new to Y (and X if match)
  A-->>X: {matched: true|false}
```
Race: X→Y and Y→X at the same moment. Without a lock, both transactions may miss each other's uncommitted row (READ COMMITTED) and nobody gets a match. Fix: lock the ordered pair first with `pg_advisory_xact_lock(hashtext(least(X,Y) || greatest(X,Y)))`, so the second transaction waits and then sees the first one's row; `UNIQUE (user_a, user_b)` guarantees one match. Proved by a parallel test in C3.

### 4.6 Find your best match
**Texts (one per user, rebuilt on profile change):**
- *self*: `"I study {department} at {university}. I work as / want to be {profession}. Hobbies: {hobbies}. {bio}. Thoughts on life: {life_thoughts}. Looking for {objective}."`
- *seeking*: `"I want a partner who {partner_preferences}. Looking for {objective}. Hobbies I'd love to share: {hobbies}."`

Age, gender, objective and **location** are **not** trusted to the vectors (embedding models are bad at numbers and places); they are SQL filters and score terms.

**Query:**
1. Hard filters = the same `WHERE` as discover (minus objective tab, plus "objective compatible": `long_term↔long_term`, `casual↔casual`, `blind_date↔any`).
2. Candidates: `ORDER BY e.self_vec <=> $mySeek LIMIT 200` (HNSW index).
3. Rerank in TypeScript:

```
score = 0.30 · sim(mySeek,  theirSelf)    // they are what I want
      + 0.20 · sim(theirSeek, mySelf)     // I am what they want
      + 0.20 · locationFit                // D-022: same district 1, same division 0.6, elsewhere 0.15
      + 0.10 · objectiveMatch             // 1 same, 0.5 blind_date with other, 0
      + 0.10 · jaccard(myHobbies, theirHobbies)
      + 0.10 · ageFit                     // 1 in the middle of both ranges, falls to 0 at the edges
compat% = round(100 · clamp((score − 0.2) / 0.6, 0, 1))   // friendlier numbers
```
Location is the largest single non-vector term (0.20), which is what "priority preference" means for `high`; `must` turns it into a hard filter in step 1. `locationFit` lives in `src/common/bangladesh.ts` (tested).
4. Reasons: same district / division / university, shared hobbies, same objective, same department, highest-overlap words. Funny verdicts by band ("90+: Bhai, eta destiny", "<40: Maybe just study partners").

**Cost:** ~3k users × 2 × 384 floats ≈ 9 MB; exact search would already be fast. HNSW is used for the lesson and the growth path.

### 4.7 Chat message
```mermaid
sequenceDiagram
  actor X as X (socket on api-1)
  participant G as ChatGateway (api-1)
  participant P as PostgreSQL
  participant R as Redis adapter
  participant G2 as ChatGateway (api-2)
  actor Y as Y (socket on api-2)
  X->>G: message:send {matchId, clientId, body}
  G->>G: rate limit 10/5 s, length ≤ 2000, member of match, not blocked
  G->>P: INSERT messages ON CONFLICT (sender_id, client_id) DO NOTHING RETURNING
  G-->>X: ack {id, createdAt}
  G->>R: emit to room match:{id}
  R->>G2: fan-out
  G2-->>Y: message:new
  Y->>G2: message:read {matchId, upToId}
  G2->>P: UPDATE match_reads
  G2-->>X: message:read (via adapter)
```
- **Auth:** `POST /api/realtime/ticket` (through the Next proxy, so cookies work) returns a random 60 s ticket stored in Redis; the socket connects to `NEXT_PUBLIC_WS_URL` with `auth: {ticket}`; the gateway takes it (`GETDEL`) once.
- Next.js rewrites don't proxy WebSockets reliably, so the socket talks to the api directly.
- Suspension or block → server calls `disconnectSockets()` on room `user:{id}`.

### 4.8 Report → auto-hide → admin
`POST /reports` inserts a row; if ≥ 3 distinct reporters have open reports on the same user in 24 h, the same transaction sets `profiles.hidden_at` and notifies admins. An admin resolves it (dismiss / warn / suspend); every step writes to `audit_logs`.

## 5. Database

```mermaid
erDiagram
  users ||--|| profiles : has
  users ||--o{ photos : has
  users ||--o{ uploads : signs
  users ||--o| profile_embeddings : has
  users ||--o{ pdf_imports : has
  users ||--o{ interests : sends
  users ||--o{ matches : "is in"
  matches ||--o{ messages : has
  users ||--o{ notifications : gets
  users ||--o{ blocks : makes
  users ||--o{ reports : files
  users ||--o{ audit_logs : acts
  users ||--o{ refresh_tokens : has
```

| Table | Key columns | Notes |
|---|---|---|
| `users` | id uuid, email citext UNIQUE, password_hash, role (`user`/`admin`), status (`active`/`suspended`), suspended_until, suspend_reason, email_verified_at, deleted_at, created_at, last_seen_at | soft delete = `deleted_at` |
| `universities` | slug PK, name UNIQUE, short_name, domains text[] (GIN), type (`public`/`private`), division, district, active | reference data, 39 rows from migration 0003 |
| `university_requests` | id, email, domain, university_name, status | "my university isn't listed"; one open request per domain |
| `profiles` | user_id PK, name, dob, gender, phone, phone_visibility, email_visibility, university_slug FK, department, session, division, district, area, area_visibility, location_scope, location_priority, hide_campus, profession, bio, hobbies text[], life_thoughts, objective, interested_in gender[], age_min, age_max, partner_preferences, completion smallint, paused_at, hidden_at, created_at, updated_at | CHECK age_min ≥ 18, age_min ≤ age_max, dob ≤ today − 18 y |
| `uploads` | id, user_id, kind (`photo`/`pdf`), public_id UNIQUE, status (`pending`/`ready`/`deleted`), bytes, format, created_at | orphan cleanup |
| `photos` | id, user_id, upload_id, position 0..4 | UNIQUE (user_id, position); position 0 = profile photo |
| `pdf_imports` | id, user_id, upload_id, status, method (`text`/`ocr`), suggestions jsonb, error, attempts, created_at | |
| `profile_embeddings` | user_id PK, self_vec vector(384), seek_vec vector(384), model, source_hash, updated_at | HNSW on both vectors |
| `interests` | from_id, to_id, created_at, seen_at | PK (from_id, to_id) |
| `matches` | id, user_a, user_b, created_at, unmatched_at | CHECK user_a < user_b, UNIQUE (user_a, user_b) |
| `messages` | id bigint identity, match_id, sender_id, client_id uuid, body, created_at | UNIQUE (sender_id, client_id); index (match_id, id DESC) |
| `match_reads` | match_id, user_id, last_read_id | read receipts |
| `notifications` | id, user_id, type (`interest`/`match`/`message`/`ocr_done`/`system`), actor_id, data jsonb, read_at, created_at | index (user_id, id DESC) |
| `blocks` | blocker_id, blocked_id, created_at | PK (blocker_id, blocked_id) |
| `reports` | id, reporter_id, reported_id, message_id?, reason, details, status (`open`/`dismissed`/`actioned`), reviewed_by, reviewed_at, created_at | UNIQUE open report per (reporter, reported) |
| `audit_logs` | id, actor_id, actor_role, action, target_type, target_id, data jsonb, ip, user_agent, created_at | trigger rejects UPDATE/DELETE |
| `email_otps` | id, email, purpose (`verify`/`reset`), code_hash, attempts, expires_at, consumed_at | |
| `refresh_tokens` | id, user_id, family_id, token_hash, expires_at, revoked_at | |
| `job_runs` | id, job, run_key UNIQUE, status, started_at, finished_at, error | scheduler idempotency |
| `daily_stats` | day PK, users, verified, by_gender jsonb, by_department jsonb, by_objective jsonb, matches, messages, reports | hourly snapshot |

Enums: `division` (8), `location_scope` (`anywhere`, `same_division`, `same_district`, `same_university`), `location_priority` (`must`, `high`), `hide_campus` (`off`, `my_department`, `my_university`), `university_type`, `gender` (`man`, `woman`, `nonbinary`, `prefer_not`), `objective` (`long_term`, `casual`, `blind_date`), `visibility` (`only_me`, `matches`, `everyone`), `report_reason`.

## 6. Caching (Redis)
| Key | What | TTL | Invalidated by |
|---|---|---|---|
| `profile:{id}` | public profile read model (before privacy filter) | 10 min | profile/photo update, suspend, delete |
| `purl:{public_id}:{variant}` | signed Cloudinary URL | 50 min | photo delete |
| `bestmatch:{id}` | top 10 result | 30 min | my embedding changes, block |
| `discover:{id}:{objective}:first` | first page only (back-navigation is instant) | 60 s | my profile/prefs change, block, shot |
| `admin:stats` | dashboard numbers | 5 min | — (hourly snapshot behind it) |
| `unread:{id}` / `unreadmsg:{id}` | badge counters | none | read / mark all read |
| `presence:{id}` | online flag | 60 s, refreshed by heartbeat | disconnect |
| `rl:{route}:{key}` | rate-limit windows | window size | — |
| `shots:{id}:{date}` | daily shot counter | until Dhaka midnight | — |
| `wst:{ticket}` | WebSocket ticket | 60 s | used once (`GETDEL`) |

Rules: cache only after the DB commit; delete (not update) on change; never cache a privacy-filtered view under a shared key (privacy is applied per viewer after the cache read). Next.js `'use cache'` only for public pages (landing, about); everything else is per-user and dynamic.

**Redis memory:** BullMQ needs `maxmemory-policy noeviction`. All cache keys have a TTL, so memory stays small; if the free 30 MB fills, writes fail loudly instead of jobs silently disappearing.

## 7. Scheduler
`@nestjs/schedule` in the worker only adds jobs; processors do the work. Every job records a `job_runs` row with a `run_key` (e.g. `purge-unverified:2026-12-11`) so two workers or a retry never run the same work twice. Times in Asia/Dhaka.

| Cron | Job | Why |
|---|---|---|
| every 5 min | `reconcile` | re-queue stuck `pdf_imports`, profiles whose embedding is older than the profile |
| every 10 min | `lift-suspensions` | `suspended_until < now()` → active, audit row |
| hourly | `cleanup-orphan-uploads` | `uploads` pending > 1 h → delete from Cloudinary |
| hourly | `stats-snapshot` | upsert `daily_stats` for today |
| daily 03:00 | `purge` | unverified users > 48 h, expired OTPs and refresh tokens, read notifications > 90 days |
| daily 03:30 | `hard-delete` | users soft-deleted > 30 days → anonymise profile, delete photos from Cloudinary, keep audit + reports |
| daily 09:00 | `cupid-drop` | precompute 3 best matches for users active in the last 7 days → notification "Today's Cupid drop 🏹" |
| daily 08:00 | `birthdays` | notify matches of users with a birthday today 🎂 |
| weekly Fri 18:00 | `nudge` | email users < 60% complete, at most once per 14 days (respect email quota) |

## 8. Security and privacy
- Email domain rule + OTP; 18+ enforced in the DB too.
- Passwords: argon2id. Tokens: httpOnly, Secure, SameSite=Lax cookies; refresh rotation with reuse detection.
- Privacy filter in one function `toPublicProfile(profile, viewer, relation)` used by every endpoint that returns a user; date of birth is never sent to others (age only).
- Photos private by default (signed URLs only); blind-date photos are always delivered blurred (`e_blur:2000`), also after a match and in chat (D-029, D-031).
- Every list and search excludes blocked, suspended, deleted, hidden and paused users.
- Rate limits: signup, OTP, login, shots, best-match, report, messages.
- Validation: `class-validator` DTOs, `whitelist + forbidNonWhitelisted`.
- Admins cannot read chats; a report on a message stores a copy of that message only.
- Audit: login success/fail, password change, account delete, every admin action, shots, matches, unmatch, blocks, reports, and failed requests (5xx, 403, 429; once a minute per user and route) (D-031).
- Admins don't use the member app: member routes answer 403 `members_only` for the admin role (D-031).

## 9. Failures
| Failure | What happens |
|---|---|
| Redis down | api: login/OTP rate limits fail closed (503), cache misses go to PostgreSQL, shots fail (counter needed), chat unavailable; worker waits and reconnects |
| Worker down | OCR/embeddings/emails queue up; reconcile job and start-up reconciliation catch up |
| Cloudinary down | uploads fail with a friendly error; existing cached URLs keep working until expiry |
| Brevo quota hit / API down | OTP job retries with backoff; user sees "code may take a few minutes" |
| Embedding model download fails | job retries; best match falls back to the SQL score (objective + hobbies + age) |
| Double click on slow network | shot is idempotent (`ON CONFLICT DO NOTHING`) |
| Socket drops | client reconnects, refetches history after the last message id it has |

## 10. Numbers (estimate)
Bangladesh has well over a million university students. For a first launch assume 20,000 users across ~40 universities, 2,000 online at peak, 150k shots/day, 400k messages/day, 10k photos (more than Cloudinary's free plan: budget for it), 20k × 2 vectors (~60 MB, HNSW now matters). One api instance + one worker is enough; the design (Redis adapter, Redis cache, `job_runs`) already allows two of each.

## 11. 5-minute walkthrough
1. Sign up with a university email (domain → university lookup), OTP, address, the ring (privacy defaults).
2. Upload a scanned CV → OCR suggestions → accept.
3. Signed private upload: show a photo URL, change the transformation → 401.
4. Discover: tabs, cursor, double click → shot (the receiver can open your profile, D-025); mutual → match (advisory lock story).
5. Best match: two vectors, hard filters, rerank formula, cache.
6. Chat across two api instances (Redis adapter), tickets.
7. Report ×3 → auto-hide → admin suspends → socket kicked, audit row.
8. Scheduler + `job_runs`: why running twice is safe.
