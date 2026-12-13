# OnlyYou: plan

**C0 + 4 commits** (C1 done; C2–C4 cover everything that was C2–C8 before 2026-12-11). Each commit is one working step: it builds, and all its tests pass. The assistant never commits; you commit and then say "committed".

Each commit has **Goals** (what we build), **UI** (pages, with skeleton / empty / error / pending states, D-017) and **Verification** (facts that can be checked). Tick a box when its check passes.

Status values: `not started` · `in progress` · `ready for commit` · `committed`

> **Review gate:** passed on 2026-12-11 (plan and D-020 approved). C2 is ready for commit (auth + profile parts done and tested).

---

## C0. Environment (`committed`)
**Goals**
- `OnlyYou/` is its own git repository (branch `main`), not part of the Documents / java practice repo.
- Docs: `README.md`, `docs/spec.md`, `docs/plan.md`, `docs/system_design.md`, `docs/decision.md`, `docs/learning.md`.
- `.gitignore`, `.gitattributes`, `backend/.env.example`, `frontend/.env.example`; real `backend/.env` and `frontend/.env.local` (git-ignored).
- Ports **3100** (web) and **4100** (api), so OnlyYou runs next to FeePay (3000/4000).

**Verification**
- [x] `git rev-parse --show-toplevel` inside `OnlyYou` prints the `OnlyYou` folder.
- [x] Neon (`neondb` + `neondb_test`), Redis Cloud and Cloudinary (shared with FeePay), Brevo key and verified sender, JWT secret: all in `backend/.env`.

---

## C1. Foundation: skeleton, config, schema, health, UI kit (`committed`)
**Goals**
- `backend/`: NestJS with two entry points (`main.ts` = api, `worker.ts` = worker). *(done)*
- Config validates every env var at start-up; a bad or missing value stops the process with exit code 1. *(done)*
- Drizzle schema for all 20 tables (incl. `universities`, `university_requests`; address and location preference on `profiles`) ([system_design.md §5](system_design.md#5-database)); migrations `0000_extensions` (citext, vector), `0001_init`, `0002_audit_append_only` (trigger), `0003_universities` (39 universities, all 8 divisions). *(done, applied to both databases)*
- `RedisService` with the `oy:` key prefix and cache-aside helpers. *(done)*
- `GET /api/health` → PostgreSQL, pgvector, Redis, Cloudinary. *(done)*
- `profileCompletion()` + Rizz label (used by seed now, ring in C2). *(done)*
- Seed: 1 admin (`admin@onlyyou.app`) + 40 students from 12 universities with addresses and location preferences, safe to run twice, `--fresh` empties dev data. *(done)*
- `frontend/`: Next.js 16.5 (cacheComponents), shadcn/ui (Base UI), **shadcn-table**, `motion`, `sonner`, `next-themes`, rose theme, `/api/*` proxy to the api. *(done)*
- Pages: landing (floating hearts, animated profile ring demo, staggered feature cards), `/status` (shadcn-table, Suspense skeleton, `loading.tsx`, `error.tsx` with Retry, "Check again" pending button + toast), funny 404. *(done)*

**Verification**
- [x] Unit tests: 18 pass (env validation, completion incl. address, email domain candidates, 64 districts, location fit).
- [x] Integration tests: 22 pass on `neondb_test` (health, citext email, 18+ check, phone check, district needs division, university FK, match pair order, append-only audit, pgvector, email → university for 6 real domains, 6 refused look-alikes).
- [x] API on 4100 answers `/api/health` all `up`; worker boots; bad env var → exit 1.
- [x] Seed run twice → 40 users created, then 0.
- [x] Frontend type-checks.
- [x] `npm run lint` and `npm run build` pass (`/` static, `/status` partial prerender).
- [x] `/status` shows the skeleton, then the table, in the browser; "Check again" shows skeleton rows + a toast; dark mode works; `/api/health` also works through the web proxy on 3100.

---

## C2. Accounts: auth + profile, privacy, photos (`committed`)
Old C2 + C3. One commit, built in two parts; both are done and tested.

### Part A. Auth: sign up, email OTP, sessions with refresh tokens, secure cookies, rate limits (`done`)
**Goals**
- `POST /auth/signup` {name, email, dob, phone?, password}: university found from the email domain with `findUniversityByEmail()` (D-006; unknown → 422 + `POST /universities/requests`), age ≥ 18, phone `01[3-9]XXXXXXXX`, password ≥ 8. Creates `users` + `profiles`, unverified.
- **Email OTP**: 6 digits, 10 min, stored as a hash, 5 attempts, sent by the **api with a direct call** to the Brevo API (moves to the worker's `mail` queue in C3). `POST /auth/verify-email`, `POST /auth/resend-otp` (1/min, 5/hour).
- **Sessions (D-020)**:
  - **Access token**: JWT, 15 min, claims `sub`, `role`, `sid` (family id). Cookie `oy_at`.
  - **Refresh token**: 32 random bytes (base64url), 7 days, only its **SHA-256** in `refresh_tokens`. Cookie `oy_rt`, `Path=/api/auth` so no other request carries it.
  - **Rotation**: every `POST /auth/refresh` revokes the old token and issues a new one in the same family (one transaction, `SELECT … FOR UPDATE` on the token row so two tabs refreshing at once don't both win).
  - **Reuse detection**: a revoked token used again → the whole family is revoked (someone kept a copy) + audit row `auth.refresh_reuse`.
  - **Logout** revokes the family; **logout everywhere** revokes all families of the user; password reset and suspension revoke all families.
  - The web app renews silently: a Next.js route handler `app/api/auth/renew` calls refresh when the access token expires and retries the request once.
- **Cookies**: `HttpOnly`, `Secure`, `SameSite=Lax`, `Path` set per cookie, no `Domain` (host-only). In production the names get the `__Host-` prefix (`__Host-oy_at`), which the browser only accepts with `Secure`, `Path=/` and no `Domain`. `Secure` cookies are allowed on `http://localhost` by Chrome, Firefox and Edge, so dev and prod use the same flags.
- **HTTPS**: production runs behind HTTPS only (api and web on the same site), `Strict-Transport-Security: max-age=31536000; includeSubDomains`, HTTP → HTTPS redirect. Optional local HTTPS with `next dev --experimental-https` to test exactly like production.
- **CSRF**: `SameSite=Lax` + every state-changing route only accepts `application/json` + an `Origin` check against `WEB_ORIGIN`.
- Forgot password: `POST /auth/forgot` (always 200, no account probing) → OTP → `POST /auth/reset`.
- Guards: `AuthGuard` (default on, `@Public()` to skip), `VerifiedGuard`, `NotSuspendedGuard`, `RolesGuard('admin')`.
- Redis sliding-window rate limits: signup 5/hour/IP, login 5/15 min per IP+email, OTP verify 5 per code, forgot 3/hour.
- Audit rows: login success/fail, logout, refresh reuse, password reset.

**UI**: `/signup`, `/verify` (6 boxes, auto-advance, resend countdown), `/login`, `/forgot`, `/reset`. Every form: field errors inline, submit button with spinner, toast on result, shake animation on wrong OTP.

**Verification**
- [x] `x@gmail.com`, `x@ac.bd`, `x@du.ac.bd.evil.com` rejected; `x@du.ac.bd` and `x@g.bracu.ac.bd` accepted with the right university; age 17 rejected.
- [x] Wrong OTP 5× → code dead; expired OTP rejected; only the hash is in the DB.
- [x] Cookie flags checked in tests: `HttpOnly`, `Secure`, `SameSite=Lax`, refresh cookie `Path=/api/auth`.
- [x] Refresh rotates; old token reused → 401 and every token of that family revoked.
- [x] Two parallel refreshes with the same token → exactly one succeeds (the other gets 409 and the session survives).
- [x] Expired access token → web renews silently, user stays logged in. *(Checked in the browser through `/api/auth/renew`, which rotated the token and returned to the page; the 15-minute expiry itself was not waited out.)*
- [x] 6th login in 15 min → 429 with `Retry-After`.
- [x] POST with a foreign `Origin` → 403; a form-encoded POST → 415.
- [x] Logout ends one device; logout everywhere and password reset end every device at once (access tokens too, via the Redis deny-list).
- [x] Tests: 26 unit, 47 integration (25 new in `test/auth.e2e-spec.ts`). Frontend type-check, lint and build pass.
- [x] Browser: gmail refused without a "request my university" box, wrong code shakes and shows tries left, right code → `/onboarding`, log out everywhere → `/onboarding` redirects to `/login?next=/onboarding`, log in returns there.

### Part B. Profile, privacy, signed private uploads, profile ring (`done`)
**Goals**
- `GET/PATCH /me/profile`; `GET /users/:id` returns a **public view** through one function `toPublicProfile(profile, viewer, relation)` (age not dob; phone/email by visibility).
- Completion stored on every profile change; ring data returned per group.
- **Address** (D-022): division → district picker (64 districts), optional area with its own visibility; **location preference** (scope + priority) in "What I want".
- Settings: phone/email/area visibility, **pause profile** (ghost mode), **hide my campus** (off / my department / my university).
- Upload flow: `POST /uploads/sign` → browser uploads straight to Cloudinary (`type: authenticated`, folder `onlyyou/`) → `POST /uploads/confirm` (verify Cloudinary signature, size ≤ 5 MB, jpg/png/webp) → photo `ready`. 1 profile + 4 extra, reorder, delete.
- Signed delivery URLs (thumb / full / **blurred** for blind-date) cached in Redis 50 min.
- Profile cache `profile:{id}` 10 min, deleted after update commits.

**UI**: `/onboarding` (big animated ring, tap an arc → jump to section, Rizz label), `/me/edit` (sections with save buttons), photo grid (drag to reorder, upload progress bar per tile, skeleton tiles), `/me/settings`.

**Verification**
- [x] Phone with `only_me` never appears to a stranger or match; `matches` shows it only to matches. *(Also email and area; `dob` is never sent; the cache is dropped after a settings change.)*
- [x] Forged signature, 20 MB file and a 6th photo are rejected. *(The 6th is refused at sign and, for an upload signed earlier, at confirm; rejected files are deleted from Cloudinary.)*
- [x] A photo URL without a valid signature (or with the blur removed) returns 401 from Cloudinary. *(Live test against real Cloudinary; a changed transformation and a forged `type=upload` form are 401 too.)*
- [x] Ring numbers match `profileCompletion()`.
- [x] Tests: 42 unit (16 new: `toPublicProfile`), 77 integration (30 new in `test/profile.e2e-spec.ts`). Frontend type-check, lint and build pass.
- [x] Browser: ring arc/row → `/me/edit#section`; sections save with inline 422 errors (bad session); hobbies as tags; 3 photos uploaded straight to Cloudinary with per-tile progress; reorder (make profile photo) and delete promote the next photo; ring updates live (10% → 70%); Privacy page saves visibility and ghost mode.

---

## C3. Finding people: PDF autofill, discover, best match (`committed`)
Old C4 + C5 + C6.

### Part A. PDF autofill: worker queues, OCR, suggestions
**Goals**
- BullMQ in the worker: queues `ocr`, `embeddings`, `mail`, `notifications`, `scheduled` (prefix `oy`). Mail moves here from C2's direct call.
- PDF signed upload (≤ 5 MB) → `pdf_imports` → `ocr` job: `unpdf` text; if < 50 chars, pages 1–3 rasterized by Cloudinary → `tesseract.js` (eng+ben) → field extractor → `suggestions`.
- **Photo suggestion from PDF** (face crop) offered as profile photo.
- Reconciliation on worker start.

**UI**: upload dropzone, animated "reading your PDF" steps (uploading → reading → done), review screen with accept/edit per field.

**Verification**
- [x] Text PDF and scanned PDF fixtures give name, email, phone suggestions. Text: `test/imports.e2e-spec.ts` (real pdf-lib PDF). Scan: checked live (Cloudinary rendered the page, tesseract read it in ~2 s).
- [x] Fake `.pdf` rejected (Cloudinary stores a renamed png as png → 422 `bad_format`, file deleted); only 3 pages read.
- [x] Job run twice → one suggestion set (job id `pdf-<id>`, a second add is a no-op; a repeated confirm returns the same import); nothing written until the user accepts.
- [x] Built: `mail` and `ocr` queues (the others arrive with their features), OTP email through the worker with 5 retries, CV face → photo only when ticked, PDF deleted after reading, reconciler at start + every 5 min. Details in D-026 (proposed).
- [x] Tests: 61 unit (19 new: extractor), 84 integration (7 new). Browser: uploaded a CV on `/me/edit`, reviewed, applied 4 fields, ring 10% → 30%.

### Part B. Discover: lists, cursor pagination, shots, matches, notifications, block
**Goals**
- `GET /discover?objective=&cursor=&limit=20`: mutual gender + age, active, verified, not paused/hidden, not blocked either way, **hide-my-campus** respected both ways, **location `must` filter both ways** (D-022), ≥ 60% + profile photo. Keyset on `(created_at, user_id)`.
- "Near you" row first for `high` priority + a Near me chip (district / division / university).
- EXPLAIN before/after in `learning.md`.
- `POST /interests/:userId`: 20/day (Redis counter, Dhaka midnight), idempotent, advisory lock on the pair, mutual → match.
- Shot notification names the sender and links to their profile, no need to shoot back first (D-025); `GET /notifications` (cursor), unread counter.
- Block, unmatch.

**UI**: objective tabs, infinite scroll with skeleton cards, cards animate in, click = profile / double-click or ❤️ = shot (heart burst animation), "It's a match!" modal with confetti, notification bell with badge, empty state "Everyone's in class. Try another tab."

**Verification**
- [x] Gender and age filters hold both ways; hidden department works. *(Also: their age range, completion, photo, paused, hidden, objective, location `must` both ways, hide-my-university both ways.)*
- [x] 100 users paged with 20 inserts in between → no duplicates, no gaps.
- [x] Two simultaneous mutual shots → exactly one match. *(5 pairs in parallel; 2 match notifications each time.)*
- [x] 21st shot → 429; blocked users vanish everywhere. *(429 with `Retry-After` to Dhaka midnight; a repeated shot is free. Blocked: discover, profile, shot, notifications, badge and matches, both ways.)*
- [x] EXPLAIN with and without the index in `learning.md`. Details in D-027 (proposed).
- [x] Tests: 69 unit (8 new: cursor), 94 integration (10 new in `test/discover.e2e-spec.ts`). Frontend type-check, lint and build pass. Browser: signed-out header and `/discover` → login checked; the signed-in pages still need a look (the dev database has no photos, so the list is empty there).

### Part C. Find your best match: embeddings + pgvector
**Goals**
- `profileToText()` self/seeking texts; numbers go to SQL, not vectors.
- `embeddings` job (debounced 30 s), `Xenova/all-MiniLM-L6-v2`, `source_hash` skips unchanged text.
- `POST /match/best`: hard filters → top 200 by `seek_vec <=> self_vec` (HNSW) → rerank (location fit 0.20, D-022) → top 10 with % and reason chips.
- Cache `bestmatch:{id}` 30 min; 5 fresh searches/hour.

**UI**: radar animation over a campus map + rotating funny lines (min 2.5 s), result cards flip in with compatibility % counting up.

**Verification**
- [x] Seeded football pair rank each other top 3. *(Real model in `test/best-match.e2e-spec.ts`: he ranks her #1 among 6 women, she ranks him in her top 3 among 5 men. The pair is also in the seed; the dev database has no photos, so it can't be shown in the browser there.)*
- [x] Hard filters hold with identical vectors (incl. location `must`). *(Also: objective compatibility, blind date fits any, their `must`, paused, completion, block.)*
- [x] With equal vectors, a same-district candidate ranks above a same-division one, which ranks above another division.
- [x] Bio edit re-embeds once; no edit, no embed. *(Two edits → one debounced job; a setting or age change queues nothing; the reconciler queues missing, stale and other-model rows.)*
- [x] Second search within 30 min served from cache. *(Block drops it; the 6th fresh search in an hour → 429 with `Retry-After`.)*
- [x] Built: `embeddings` queue + processor + reconciler in the worker, `POST /match/best`, `/match` page (radar, flip-in cards, count-up %). Details in D-028 (proposed).
- [x] Tests: 84 unit (15 new: texts, score), integration: 8 new in `test/best-match.e2e-spec.ts`. Frontend type-check, lint and build pass. The real worker embedded the dev profiles (44 of 46 while checked); there Oishi is Tahsin's nearest woman by vector (0.68, next 0.50). Browser: signed-out `/match` → login checked; the signed-in page was not looked at (no photos in the dev database, and the sign-in needs the seed password).

---

## C4. Talking and safety: contacts, live chat, reports, admin, scheduler (`committed`)
Old C7 + C8. Chat was first moved to "coming soon" (D-029), then shipped in Part C (D-031). Matched people get both: contact details and live chat.

### Part A. Contacts on a match
**Goals**
- A mutual match always sees phone, email and the new social handles (WhatsApp, Instagram, Telegram, Snapchat); settings decide only whether everyone else does.
- Handles are edited in the Contact section of `/me/edit`, checked for format, and shown as tap-to-open links (wa.me, instagram.com, t.me, snapchat.com/add).
- The "It's a match!" dialog and the match's profile show the contacts, next to "Send a message" (Part C).
- Blind date stays blind after a match, in chat too (no 10-message unblur).

**Verification**
- [x] A match sees phone, email and handles even when set to only me; a stranger or admirer does not.
- [x] Handles are cleaned (`@name`, profile links, `01…` → `+880…`) and bad ones are refused.
- [x] A blind-date match still sees blurred photos, and sees the contacts.

### Part B. Safety and admin: reports, suspend, soft delete, audit, scheduler, dashboard
**Goals**
- `POST /reports` for a profile, or a message they sent you (Part C); 3 distinct reporters in 24 h → auto-hide + admin notified.
- Admin API + `/admin`: demography (by university, division, district too), university requests (approve → adds the university), pairs and signups per day, report queue, user search, suspend/lift, soft delete/restore, unhide, audit log.
- `AuditService.log()` in the same transaction as each action.
- Suspension/soft delete: all refresh-token families revoked, access tokens denied, hidden everywhere.
- Scheduler: lift suspensions, orphan uploads, stats snapshot, purge, 30-day anonymise; `job_runs` makes each safe to run twice. **Left for later (user, 2026-12-11):** Cupid drop, birthday ping, weekly nudge email.

**UI**: every admin table is **shadcn-table** with server-side pagination, sorting, filters and its loading skeleton; demography charts; confirm dialogs for suspend/delete with reason field. Report button on profiles; Admin link in the header for admins.

**Verification**
- [x] Suspended user: login → 403 with reason (auth suite); refresh fails; access token refused; gone from lists.
- [x] Soft delete restore within 30 days, not after; anonymise after 30 days, once.
- [x] `UPDATE audit_logs` fails in the DB (schema-rules suite).
- [x] Each job run twice → effect once; a failed run can be retried.
- [x] Non-admin → 403 on every `/admin/*` route.
- [x] Admin pages checked in a browser with a signed-in admin (2026-12-13): dashboard, reports with a quoted message, university requests with Approve/Reject, activity in plain words; member pages send the admin to /admin.

### Part C. Live chat, message reports, profile and photo UI (D-031)
**Goals**
- Socket.IO with the Redis adapter; the socket signs in with a one-time ticket (`POST /realtime/ticket`, 60 s, used once). Rooms per user, per login session and per match.
- Chat only for an active match with no block either way. `message:send` is idempotent on (sender, clientId); `message:read`, `typing`, presence (Redis, 60 s). History pages with `before`, catch-up with `after`.
- Logout, suspension, block and unmatch close sockets or the chat at once; a new match joins its room live.
- Rate limits: 10 messages / 5 s, 30 read marks / 10 s, 30 handshakes / min per IP.
- Stability: the pg pool survives Neon dropping idle connections (error listeners, keep-alive, timeouts); Redis clients wait for a connection that is still coming up and close gracefully; a 5xx never signs the web app out.
- Report a message: the report keeps a copy of that one message; admins never read chats.

**UI**: `/chats` (list with search, presence, typing, unread; two panes from `md` up), the conversation (optimistic send, Sending / Sent / Seen, retry, offline queue sent on reconnect, day separators, icebreakers, report / unmatch / block), unread badge in the header, "Message" on a match's profile. Profile page with a swipeable photo gallery and prompt cards; discover cards with photo count and floating heart. Photos: pick or drop several at once, 3 upload in parallel with progress and retry.

**Verification**
- [x] Two people chat live; a reconnect catches up; the same clientId twice stores one message; unmatched, blocked, empty or too long → error ack, nothing stored.
- [x] 11 messages at once → 10 stored, 1 `rate_limited`; a ticket works once; logout disconnects that session's socket.
- [x] Two api instances still chat (Redis adapter); a lost idle database connection does not take the api down.
- [x] A message report stores a copy; someone else's message, a message from another chat or a missing one → 404; the admin queue shows the copy.
- [x] Tests: 84 unit, 123 integration (`test/chat.e2e-spec.ts`: 11; a refresh with no cookie now answers a clean 401).
- [x] Browser: live chat with a second user on a real socket: presence, typing, Sent → Seen, live replies, list reorder, header badge on another page; the api restarted mid-chat → "Reconnecting…", the queued message was delivered on its own after the restart and marked Seen. Report a message from the chat.

---

## Plan change log
| Date | Change | Approved by |
|---|---|---|
| 2026-12-11 | Plan created: C0 environment + 8 commits | User |
| 2026-12-11 | Recommended decisions and extra features accepted (D-006, D-012, D-017, D-018) | User |
| 2026-12-11 | Ports moved to 3100/4100 (FeePay uses 3000/4000) | — |
| 2026-12-11 | C2 expanded: refresh-token rotation + reuse detection, Secure/HttpOnly cookies, HTTPS, CSRF (D-020) | User |
| 2026-12-11 | Development paused after C1 for plan review | User |
| 2026-12-11 | Rebrand to OnlyYou for all Bangladeshi universities (D-021); universities table (D-006); address as a priority preference (D-022) | User |
| 2026-12-11 | C2: signed-in landing is a small `/onboarding` placeholder (name, university, ring %, log out) until C3 builds the wizard; `GET /auth/me` added | — |
| 2026-12-11 | Plan and D-020 approved; C2 starts. OTP email is a direct Brevo call from the api in C2, moved to the worker queue in C4 | User |
| 2026-12-11 | Plan cut to C0 + 4 commits: C2 = old C2+C3 (accounts), C3 = old C4+C5+C6 (finding people), C4 = old C7+C8 (talking and safety). Commit numbers in all docs and comments renumbered | User |
| 2026-12-11 | C2 part B built: `/me/profile`, `/me/settings`, `/users/:id` (privacy filter), signed uploads + photos, `/profiles/options`; details in D-024 (proposed) | — |
| 2026-12-11 | Receivers of a shot can open the sender's profile without accepting first (D-025, replaces D-012); `GET /users/:id` relation `admirer` | User |
| 2026-12-11 | C3 part A built: PDF autofill (mail + ocr queues, extractor, review card on `/me/edit`); details in D-026 (proposed) | — |
| 2026-12-11 | C3 part B built: discover, shots, matches, notifications, block; details in D-027 (proposed) | — |
| 2026-12-11 | C3 part C built: embeddings + pgvector best match, `/match`; details in D-028 (proposed) | — |
| 2026-12-11 | C4 scope: live chat moved to "coming soon" (kept on `feature/chat-later`); matches share phone, email and social handles instead; blind date stays blind; reports for profiles only; Cupid drop, birthday ping and weekly nudge left for later (D-029) | User |
| 2026-12-11 | C4 built: contacts on a match, reports + auto-hide, admin API and `/admin`, scheduler with `job_runs`; details in D-029 (proposed) | — |
| 2026-12-11 | "Looking for" optional, 0–3 choices; "Interested in" needs one; login lands on Discover; System status only under admin; dev admin is admin@onlyyou.com (D-030) | User |
| 2026-12-12 | Live chat shipped (C4 part C): WebSocket chat, profile and photo UI, multi-photo upload, database and Redis stability fixes (D-031) | User |
| 2026-12-13 | Message reports added; blind date stays blind in chat; admin "messages per day" chart, Cupid drop, birthday ping and weekly nudge left for later; no deployment for now | User |
| 2026-12-13 | Admins kept out of the member app; public "request your university" button on the homepage; audit log also covers shots, matches, unmatch, blocks and failed requests (D-031) | User |
