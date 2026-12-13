# OnlyYou: decisions

Each entry: Context · Options · Decision · Scaling · Revisit when.
Status is **Accepted** (you approved) or **Proposed** (waiting for your yes). On 2026-12-11 you accepted every recommendation below ("use the recommended").

---

## D-001: Stack (2026-12-11) · Accepted
**Context:** you chose it.
**Decision:** Next.js + NestJS + PostgreSQL + Drizzle. Same base as FeePay, so auth, config and test harness patterns carry over.

## D-002: Three processes: web, api, worker (2026-12-11) · Accepted
**Context:** OCR (seconds of CPU per page) and embeddings (model in memory) must not block HTTP or WebSocket traffic.
**Options:** (a) one process; (b) api + worker; (c) a separate service for OCR.
**Decision:** (b). The worker uses `NestFactory.createApplicationContext` (no HTTP).
**Revisit when:** OCR load needs its own machine.

## D-003: Redis Cloud for cache, rate limits, queues, Socket.IO adapter, presence (2026-12-11) · Accepted
**Context:** FeePay used in-memory cache (only correct with one instance). Here chat across instances needs Redis anyway, and you asked for caching "considering the use case".
**Options:** (a) in-memory cache + Redis for queues; (b) **Redis for all shared state**; (c) PostgreSQL for everything (pg-boss, LISTEN/NOTIFY).
**Decision:** (b). One free Redis Cloud database, `maxmemory-policy noeviction`, every cache key with a TTL, key prefixes per concern (`c:`, `rl:`, `bull:`, `io:`).
**Complexity cost:** Redis down = chat and rate-limited routes down (fail closed). Free plan ~30 MB.
**Shared with FeePay (your call, 2026-12-11):** both learning projects use the same Redis Cloud database. Every OnlyYou key, BullMQ queue and Socket.IO channel starts with `REDIS_PREFIX=oy` (tests: `oy-test`), so neither app can read or delete the other's keys. Never run `FLUSHDB`; tests delete only `oy-test:*`. The 30 MB is now shared.
**Revisit when:** memory > 70% → split cache into a second Redis with `allkeys-lru`.

## D-004: Files: Cloudinary `type: authenticated` + signed upload from the browser (2026-12-11) · Accepted
**Context:** must be "signed, from the frontend, private". Photos must never leak; blind-date photos must stay blurred.
**Options:**
- (a) **Cloudinary authenticated**: signed direct upload, signed delivery URLs whose signature covers the transformation (blur, resize, face crop) → server-enforced blur, thumbnails for free, PDF page → image for OCR. You already have an account. Caveat: signed URLs do not expire on the free plan (expiring tokens are a paid add-on); they are unguessable and per-asset, and deleting the asset kills them.
- (b) Supabase Storage private bucket: signed upload URLs + **expiring** signed download URLs, free, no card. No free image transformations (blur/thumbnail must be done by us with `sharp` in the worker).
- (c) Cloudflare R2 presigned PUT/GET: expiring, cheap, but needs a card and has no transformations.
**Decision:** (a). If you want hard expiry on photo URLs, pick (b).
**Shared with FeePay (your call, 2026-12-11):** same Cloudinary account; OnlyYou signs uploads only into `CLOUDINARY_FOLDER=onlyyou`, and cleanup jobs only delete inside that folder.
**Revisit when:** a URL leaks in practice, or we move to a paid plan.

## D-005: Password + one-time email OTP (2026-12-11) · Accepted
**Options:** (a) password, OTP only to verify the email and reset the password; (b) passwordless OTP on every login.
**Decision:** (a). (b) sends an email on every login and would burn the free Brevo quota (300 emails/day). argon2id for hashes.
**Email transport:** the Brevo transactional API (`BREVO_API_KEY`, verified sender `BREVO_SENDER_EMAIL`), called with plain `fetch` from the worker. No SMTP, no SDK.

## D-006: University email rule: a universities table (2026-12-11) · Accepted
**Context:** OnlyYou is for students of every university in Bangladesh (D-021). Each university has its own email domain(s); students often get a subdomain (`student.x.edu`, `g.x.ac.bd`).
**Options:** (a) **a `universities` table** (slug, name, domains[], division, district), an email is accepted when its domain or a parent of it is listed; (b) a generic pattern: any `*.edu`, `*.edu.bd`, `*.ac.bd` address; (c) an allow-list in env.
**Decision:** (a), chosen by you on 2026-12-11 (a side chat had briefly switched the code to (b); reverted). Only real universities get in (no schools, colleges or random `.edu` sites), every profile gets a proper university name and home city, and "same university" / "hide my university" / admin charts by university work. Migration 0003 seeds 39 universities across all 8 divisions; an unknown domain gets a "Request my university" form (`university_requests`), and admins add it.
**Matching:** `domainCandidates(email)` lists the domain and its parents; `universities.domains && candidates` (GIN index); the longest match wins. A bare public suffix (`ac.bd`) is never listed, so it never matches.
**Complexity cost:** someone must keep the list current; the seeded domains must be **verified before launch**.
**Revisit when:** request volume shows many missing universities.

## D-007: Discover order and cursor (2026-12-11) · Accepted
**Options:** (a) newest first, keyset on `(created_at, id)`; (b) last active first (unstable: the sort key changes while you scroll → duplicates); (c) daily shuffle `md5(id || today)` (fun and fair, but no index; fine below ~10k users).
**Decision:** (a) now; (c) as a later "shuffle" toggle.

## D-008: pgvector on Neon, two vectors per user (2026-12-11) · Accepted
**Context:** best match must compare *my preferences* with *their details* (and the reverse).
**Options:** (a) one vector per user (who I am + what I want mixed: "I like football" and "I want someone who likes football" look the same, but the meaning differs); (b) **two vectors: self and seeking**; (c) a separate vector DB (Pinecone/Qdrant).
**Decision:** (b) in PostgreSQL with pgvector (Neon supports it; Drizzle has a `vector` column type and `cosineDistance`). Filters and vectors in one SQL query, one source of truth.

## D-009: Embeddings run locally in the worker with transformers.js (2026-12-11) · Accepted
**Options:** (a) **`@huggingface/transformers` with `Xenova/all-MiniLM-L6-v2` (384 dims)**: small (~25 MB quantized), fast on CPU, no key, English only; (b) the same library with `Xenova/paraphrase-multilingual-MiniLM-L12-v2` (384 dims, ~120 MB, understands Bangla too); (c) Google Gemini embeddings (free tier, needs `GEMINI_API_KEY`); (d) OpenAI `text-embedding-3-small` (paid key).
**Decision:** (a), chosen by you (`EMBEDDING_PROVIDER=transformers`, `TRANSFORMER_MODEL=Xenova/all-MiniLM-L6-v2`). Pipeline `feature-extraction` with `pooling: 'mean', normalize: true`, so cosine = dot product. The model downloads from Hugging Face on first run and is cached in `MODEL_CACHE_DIR`. All code goes through one `embed(texts)` function.
**Known limit:** Bangla-script text embeds poorly (Banglish in Latin letters is so-so). Because both (a) and (b) are 384 dims, switching to (b) is a one-line env change plus a re-embed job; no migration.
**Revisit when:** many profiles are written in Bangla, or match quality is poor in testing.

## D-010: PDF field extraction: rules first, LLM optional (2026-12-11) · Accepted
**Options:** (a) regex + labelled sections (free, predictable, weak on free-form CVs); (b) send OCR text to an LLM (Gemini free tier / Claude) to return JSON (much better, needs a key, sends personal data to a third party); (c) both: rules, then LLM only if the user ticks "use AI to read my PDF".
**Decision:** (a) in C3; (c) later if you want it.

## D-011: WebSocket auth with a short ticket (2026-12-11) · Accepted
**Context:** the browser calls the api through the Next.js proxy (same origin, cookies), but Next rewrites don't carry WebSockets reliably.
**Options:** (a) socket sends the access cookie cross-origin (needs CORS credentials, breaks if api is on another site); (b) **`POST /api/realtime/ticket` → random 60 s single-use ticket in Redis → `io(WS_URL, {auth: {ticket}})`**; (c) put the JWT in the socket query string (ends up in logs).
**Decision:** (b).

## D-012: Shots are anonymous until mutual (2026-12-11) · Replaced by D-025
**Context:** you said a double click "will send an interested notification to that user". Showing who shot can feel pushy and invites harassment on a small campus.
**Options:** (a) notification names the sender; (b) **"Someone shot their shot at you 👀"**, the name is revealed only on a match; (c) (b) + a hint ("someone from your district").
**Decision:** (b).

## D-013: Chat only after a match (2026-12-11) · Accepted
**Decision:** chat opens only for matched pairs; unmatch or block closes it for both. Stops unsolicited messages, the #1 problem on dating apps.

## D-014: Soft delete and hard purge (2026-12-11) · Accepted
**Decision:** admin delete and "delete my account" set `deleted_at` (hidden everywhere, sessions revoked, restorable 30 days). After 30 days the scheduler anonymises the profile and deletes photos from Cloudinary; reports and audit rows stay (needed for safety history).

## D-015: Audit log is append-only in the database (2026-12-11) · Accepted
**Decision:** a trigger raises on UPDATE/DELETE of `audit_logs`; the row is written in the same transaction as the action, so there is never an action without a log or a log without an action.

## D-016: Env files per app (2026-12-11) · Accepted
**Decision:** same as FeePay: `backend/.env` (all secrets, api + worker), `frontend/.env.local` (only `API_URL` and `NEXT_PUBLIC_WS_URL`, no secrets). Only `.env.example` files are committed.

## D-017: UI kit: shadcn/ui (Base UI) + shadcn-table + motion (2026-12-11) · Accepted
**Context:** you asked for proper animation, skeletons, loading states and shadcn/ui, especially its table (shadcn-table).
**Options for the shadcn base:** (a) **Base UI** (shadcn default, same as FeePay); (b) Radix UI; (c) React Aria.
**Decision:** (a). shadcn-table is a registry item copied into `frontend/components/ui/shadcn-table/` (installed from `https://www.shadcn-table.com/r/base/shadcn-table.json`); it is used for **every table** (admin users, reports, audit log, demography breakdowns, job runs). Animations with `motion` (Framer Motion): page transitions, card enter/exit, the profile ring, "It's a match!" burst, the best-match radar. `sonner` for toasts.
**Rules (apply to every page):**
1. Every route has a `loading.tsx` with a **skeleton shaped like the real content** (no lone spinners).
2. Every list has three states: skeleton, empty (a funny illustration + one action), error (plain sentence + Retry).
3. Every button that calls the server shows a pending state (spinner inside the button, disabled) and a toast on success/failure.
4. Animations respect `prefers-reduced-motion` (`MotionConfig reducedMotion="user"`), last ≤ 300 ms for UI and never block input.
5. Tables load server-side pages (manual pagination/sorting) with the table's built-in loading skeleton.
**Revisit when:** never for this project.

## D-018: Recommended extra features are in scope (2026-12-11) · Accepted
**Context:** you said "use the recommended feature too".
**Decision:** these are part of the spec and the plan: Rizz-level ring label · 20 shots/day · blind-date blur until 10 messages each · hide my campus (off / my department / my university) · pause profile (ghost mode) · block and unmatch · auto-hide after 3 reports · admins can't read chats (reported message copied) · icebreakers in chat · birthday ping to matches · weekly nudge email · Cupid drop (daily best matches) · photo suggestion from the PDF (face crop) as the last item of C3.

## D-019: Neon project and test database (2026-12-11) · Accepted
**Decision:** dev data in database `neondb`, tests in `neondb_test` (created 2026-12-11, same Neon project). Both URLs use `sslmode=verify-full` with channel binding enabled in the pool. pgvector 0.8.7 is available on this Neon project (PostgreSQL 18.7).

## D-020: Refresh tokens and secure cookies (2026-12-11) · Accepted
**Context:** you asked for refresh tokens and HTTPS cookies.
**Decision:** short access JWT (15 min, cookie `oy_at`, `Path=/`) + opaque refresh token (7 days, cookie `oy_rt`, `Path=/api/auth`, only its SHA-256 stored), rotated on every refresh, reuse of a revoked token revokes the family. All cookies `HttpOnly; Secure; SameSite=Lax`, host-only; `__Host-` prefix in production. Production is HTTPS-only with HSTS. CSRF: SameSite=Lax + JSON-only + Origin check.
**Why not localStorage:** any XSS could read and steal the token for days.
**As built (C2):**
- The refresh cookie is `__Secure-oy_rt` in production, not `__Host-`: `__Host-` requires `Path=/`, and this cookie's path is `/api/auth`.
- **Two-tab race:** a token revoked by rotation less than 10 s ago, while its family still has a live token, answers **409** instead of killing the family; the losing tab simply retries with the cookie the winner already set. Older reuse, or reuse after logout, still revokes the family.
- **Logout is immediate:** access JWTs can't be recalled, so a revoked family id goes on a Redis deny-list (`revoked-sid:{sid}`) for the access-token lifetime; `AuthGuard` refuses those tokens. Redis down → 503 (fail closed).
- **OTP hash** = HMAC-SHA256 with the server secret, not plain SHA-256 (a 6-digit code's SHA-256 is reversed by trying all 1,000,000 codes).
- **CSRF:** `Origin`, when present, must equal `WEB_ORIGIN`; a body must be JSON (415 otherwise). Requests without `Origin` (curl, the Next.js renew route) are not a browser acting for a victim, so they pass.
- **Page loads:** a server-rendered page whose access cookie expired redirects to `GET /api/auth/renew?next=…` (a Next.js route handler under `/api/auth`, so the browser sends the refresh cookie); client fetches renew with `POST /api/auth/refresh` and retry once.
**Revisit when:** the api moves to a different site than the web app (then SameSite=None + CSRF token).

## D-021: Rebrand to OnlyYou, for every university in Bangladesh (2026-12-11) · Accepted
**Context:** you asked to remove SUST everywhere and open the app to all universities of Bangladesh.
**Decision:** the app is **OnlyYou**. Code, env, Redis prefix (`oy:`, tests `oy-test:`), Cloudinary folder (`onlyyou`), package names and UI copy no longer mention SUST; campus jokes are generic (canteen, adda, tong cha). SUST remains only as **one row** of the universities table, like the other 38, so its students can still join.
**Not renamed:** the project folder is still `OnlySUST/` (renaming it would move the git repo and this working session; do it when no session is open). The Brevo sender is your own verified address, which happens to be a student.sust.edu address; change it in Brevo → Senders if you want a neutral sender.
**Complexity cost:** a public launch is bigger (numbers in system_design.md §10).

## D-022: Address as a priority preference (2026-12-11) · Accepted
**Context:** you asked to add the address as a priority preference.
**Options:** (a) **division + district (structured) + free-text area**, with a location preference and a priority; (b) GPS coordinates and distance in km; (c) free-text address only.
**Decision:** (a). Division (8) and district (64, list in `src/common/bangladesh.ts`) are shown to others; the area (e.g. "Mirpur 10") has its own visibility, `only_me` by default. GPS (b) is too sensitive for a dating app and needs consent; free text (c) can't be filtered.
**Preference:** `location_scope` = `anywhere` · `same_division` (default) · `same_district` · `same_university`; `location_priority` = `high` (default) or `must`.
- `must`: a hard SQL filter in discover and best match, **both ways** (I only see people in my scope, and only people whose `must` scope includes me see me).
- `high`: nobody is hidden, but `locationFit` is the largest non-vector score term (0.20) and discover shows a "Near you" row first.
**Privacy:** never the area to strangers; never coordinates. The address adds 5 points to the profile ring.
**Revisit when:** users ask for "within X km" — then add an opt-in, rounded location.

## D-023: OTP email in C2 is a direct call from the api (2026-12-11) · Done: moved to the `mail` queue in C3
**Context:** the plan said both "C2: sent by the worker" and "C3: mail moves to the worker from C2's direct call".
**Options:** (a) **the api calls Brevo with `fetch` right after the sign-up transaction commits; C3 moves it to a BullMQ `mail` queue**; (b) add BullMQ in C2 just for mail.
**Decision:** (a), chosen by you. Auth stays small; a failed send is logged and the user presses "Resend". The sign-up response does not wait on a retry loop.
**Revisit when:** C3 (the move is planned).

## D-024: Profile, privacy and photo details (2026-12-11) · Proposed
**Context:** the spec leaves a few profile/photo behaviours open. Built as below; say if you want any changed.
**Decisions:**
- **Not editable:** date of birth and university (they decide 18+ and who may join). Name, phone and everything else are.
- **Photos:** only `kind: photo` can be signed in C2 (PDF arrives with OCR in C3). New photos take the lowest free position; deleting one moves the later ones up, so deleting the profile photo makes the next one the profile photo. Reorder sends every id in the new order.
- **Blind date:** a `blind_date` profile's photos are blurred (`e_blur:2000`) for everyone except the owner, matches included, until C4 adds the 10-message unlock.
- **Ghost mode:** strangers get 404 on the profile; people you already matched with, and people you shot at (D-025), can still open it. Discover/search filtering is C3.
- **Not visible = 404:** unknown, unverified, suspended, deleted, report-hidden or blocked (either way) profiles all answer 404, so none can be told apart.
- **Settings save on each change** (with a spinner on that row and a toast), not with one Save button. Profile sections each have their own Save.
- **Images** are rendered with `next/image unoptimized`: the signed URL goes straight from Cloudinary to the browser, never through the Next.js image cache.
- **Form choices** (8 divisions, 64 districts, enums) come from `GET /api/profiles/options`, so the web app has no second copy of the district list.
**Revisit when:** C4 (blur unlock), or if you want any of these the other way.

## D-025: You can see who shot their shot at you (2026-12-11) · Accepted
**Context:** you decided that someone who receives a shot can open the sender's profile without shooting back first. This replaces D-012 (anonymous until mutual).
**Decision:** the shot notification names the sender and links to their profile. `GET /users/:id` treats "they shot at me" as its own relation, `admirer`:
- the profile opens, even if the sender has since turned on ghost mode;
- fields shared with `matches` only (phone, email, area) stay hidden until the shot is mutual; blind-date photos stay blurred;
- it works one way: shooting at someone gives the sender nothing extra.
**Safety:** block still hides everything both ways, and the 20 shots/day limit stays.
**Revisit when:** shots are used to harass (then add a "mute shots from strangers" setting).

## D-026: PDF autofill details (2026-12-11) · Proposed
**Context:** the spec says what autofill reads, not what happens around it. Built as below; say if you want any changed.
**Decisions:**
- **The PDF is deleted after reading.** Once the suggestions are saved (or the third try fails), the file is removed from Cloudinary and its `uploads` row marked `deleted`. A CV is full of personal data and we only need the suggestions.
- **At most 3 pages** (`OCR_MAX_PAGES`) are read, for text PDFs and scans alike. Limits: 5 MB, 10 PDF uploads a day per user.
- **Suggestions offered:** name, phone, department, profession, hobbies, bio. The extractor also finds email and date of birth, but those are fixed on the account (D-024), so the review screen doesn't offer them. Fields the profile already has start unticked; empty ones start ticked; nothing changes until "Use selected".
- **Photo from the CV:** Cloudinary crops page 1 around a face into a new private image. Only if a face is found is it offered; it becomes a photo only when ticked, and it can't push past 5 photos.
- **Downloading the PDF** uses Cloudinary's signed API download link: new Cloudinary accounts refuse to deliver PDFs through normal URLs (a security default), while page → PNG renders still work.
- **Progress:** the page asks `GET /me/imports/:id` every 1.5 s (2 min at most). The `ocr_done` notification over WebSocket comes with notifications in Part B.
- **Retries:** 3 tries with backoff; a reconciler at worker start and every 5 min re-queues imports whose job was lost.
**Revisit when:** autofill misses too much on real CVs (then the optional AI step in D-010).

## D-027: Discover, shots and notifications details (2026-12-11) · Proposed
**Context:** C3 Part B left some behaviour open. Built as below; say if you want any changed.
**Decisions:**
- **You browse only from a profile you could be listed with:** gender, who you're into and ≥ 60% (with a profile photo). Otherwise `/discover` and shots answer 422 `profile_incomplete` and the page links to the ring.
- **People you already shot at stay in the list** with a filled ❤️; people who shot at you get a "Shot at you 👀" badge (D-025).
- **Unmatch forgets both shots**, so the pair can start over; shooting again revives the same match row. **Block** ends any match, forgets shots, and hides the other person from discover, profile, shots, notifications and matches, both ways.
- **Notifications are polled** (badge every 30 s and on tab focus; the list on opening the bell, which marks them read). WebSocket push comes with chat in C4. The unread count is a capped `COUNT` (≤ 99) in PostgreSQL, not a Redis counter.
- **First discover page cached 60 s** (`discover:{id}:{objective}:first`), dropped on my profile change, shot, block or unmatch.
- **Near you row** (priority `high`, scope not `anywhere`): up to 10 people inside my scope, above the full list. The "Near me" chips filter the whole list by district, division or university.
- **The profile page** is `/u/[id]`; the match dialog links there until chat exists.
**Revisit when:** lists feel stale (then push over WebSocket), or users want to hide people they already shot.

## D-028: Best match details (2026-12-11) · Proposed
**Context:** C3 Part C left some behaviour open. Built as below; say if you want any changed.
**Decisions:**
- **Who may search:** the same bar as discover (gender, who you're into, ≥ 60%); otherwise 422 `profile_incomplete`. Candidates pass the discover hard filters plus "objective compatible" (same objective, or either side on a blind date).
- **Embeddings** run in the worker's `embeddings` queue. The api queues a job only when a field that goes into the texts changes (department, profession, hobbies, bio, life thoughts, objective, partner preferences), with a **30 s debounce** (BullMQ deduplication: a new edit replaces the waiting job and restarts the timer). The worker skips the model when `source_hash` (model + both texts) is unchanged. A reconciler (start-up + every 5 min) queues profiles with no embedding, an embedding older than the profile, or one from another model.
- **Cache and limit:** `bestmatch:{id}` for 30 min. Only cache misses count against **5 fresh searches an hour**; "Search again" skips the cache and counts. The cache is dropped when my embedding, my profile or settings change, and on block (both sides).
- **No embedding for me yet** (new profile, model down): the list is ranked by the SQL terms only (location, objective, hobbies, age, scaled to 0..1) and the page says so (`mode: basic`). Candidates without an embedding are left out of semantic results until the reconciler catches up.
- **HNSW with filters:** `hnsw.ef_search = 200` and `hnsw.iterative_scan = relaxed_order` (pgvector 0.8 on Neon) inside the query's transaction, so strict filters still return up to 200 candidates; the rerank fixes the order.
- **Reasons** (at most 4): same district / division, same campus / department, shared hobbies, same objective, then up to 2 meaningful words in both "what I want" and "who they are".
- **Page:** `/match`, header link "Best match". Opening it shows the cached result if there is one (still behind the 2.5 s radar); "Search again" runs a fresh search.
**Revisit when:** Bangla text matters (switch the model, D-009), or people want to filter best match by objective.

## D-029: Contacts instead of chat; safety and scheduler details (2026-12-11) · Proposed · Chat part superseded by D-031
**Context:** The user moved live chat to "coming soon" and chose contact sharing for matches. The rest of C4 Part B was built as below; say if you want any of it changed.
**Decisions (user):**
- **Chat is postponed.** The WebSocket chat code is kept on the local branch `feature/chat-later`. The `messages` and `match_reads` tables stay, unused. Icebreakers and message reports wait for chat. Where chat would be, the app says "Chat coming soon 💬".
- **A mutual match always sees phone, email and social handles**, whatever the visibility settings say. The settings only decide whether strangers and admirers see them too (`everyone`).
- **New optional handles:** WhatsApp (a number; a BD `01…` number is stored as `+880…`), Instagram, Telegram and Snapchat usernames. The api checks the format and strips a leading @ or a pasted profile link; the database checks the format too. One `social_visibility` setting (default `matches`).
- **Blind date stays blind:** photos stay blurred after a match. The 10-message unblur went with chat. Contacts are still shared.
- **Reports stay, for profiles only.** Cupid drop, birthday ping and the weekly nudge email are left for later.
**Decisions (proposed):**
- **Reports:** one open report per reporter and person (a repeat answers `already: true`); 10 a day per reporter. When 3 different people report someone within 24 h, the profile is hidden and every admin gets a `system` notification. Admin accounts are never auto-hidden.
- **Admin actions:** suspend (1, 3, 7 or 30 days, or until lifted), lift, soft delete, restore (within 30 days), unhide, and resolving a report (dismiss / warn, which sends a `system` notification / suspend). Each action and its audit row commit in one transaction. Suspend and delete revoke every session at once. Admins can't act on themselves or other admins here.
- **Scheduler** (worker, Asia/Dhaka), each run claimed through `job_runs.run_key` (a failed run may be retried, a done one is skipped):
  - lift ended suspensions every 10 min;
  - remove uploads left unconfirmed for 24 h, hourly;
  - snapshot `daily_stats`, hourly;
  - purge expired codes and tokens, read notifications older than 90 days and job rows older than 60 days, at 03:00;
  - anonymise accounts deleted 30+ days ago at 03:30. The user row stays for reports and the audit log; email becomes `deleted+<id>@onlyyou.invalid`, personal fields are cleared, photos are removed from Cloudinary, shots, notifications and sessions are deleted, and matches are closed.
**Revisit when:** chat ships (bring back `feature/chat-later`, message reports, icebreakers and the unblur question), or people ask to hide contacts from matches.

## D-030: "Looking for" is optional and multi-select; "Interested in" needs one (2026-12-11) · Proposed
**Context:** The user asked that "Looking for" allow zero, one, two or three choices and not be required, and that "Interested in" need at least one.
**Decisions (user):** `profiles.objectives` is a list of 0–3 (it replaces the single `objective`; old values were copied over). "Interested in" must have at least one choice to save. Login lands on Discover. System status is linked only from the admin tabs.
**Decisions (proposed):**
- **Discover tabs:** a person shows in every tab they picked. Someone who picked nothing shows in Long term and Casual, not in Blind date (that tab needs the blur they never chose).
- **Blind date blur:** anyone who picked blind date has blurred photos everywhere, even in the other tabs, so a clear photo never leaks.
- **Best match:** compatible when the lists share a choice, either side picked none, or either side picked blind date. Score: shared choice 1, open or blind date 0.5, otherwise 0.
- **Profile ring:** "Looking for" no longer earns points; its 8 points moved to "Interested in" (now 15).
- **Discover gate:** the "Almost there" card names each missing item (gender, interested in, photo, 60%) with a link to fix it.
**Revisit when:** people ask to hide blind-date blur outside the blind date tab.

## D-031: Live chat ships; message reports (2026-12-12, 2026-12-13) · Proposed
**Context:** The user asked for WebSocket chat after all, handled properly, because PostgreSQL sometimes broke while sockets were in use. Later they asked for message reports and confirmed that blind date stays blind.
**Decisions (user):**
- **Chat ships**, between active matches only (D-013). Contacts stay shared as in D-029.
- **Blind date stays blind**, in chat too: no 10-message unblur.
- **Message reports:** you can report a message the other person sent you.
- **Left for later:** the admin "messages per day" chart, Cupid drop, birthday ping, weekly nudge email. No deployment for now.
**Decisions (proposed):**
- **Why PostgreSQL broke:** Neon closes idle connections. The pg pool had no `error` listener, so the drop surfaced as an uncaught error that took the api down. Now the pool and each client have listeners, plus TCP keep-alive, a 10 s connect timeout, a 20 s statement timeout and a 30 s idle timeout. Socket handlers that don't need the database (typing, presence) never touch it.
- **Socket sign-in:** a one-time ticket (D-011) checked in the handshake middleware. A refusal carries a code (`bad_ticket`, `not_allowed`, `unavailable`); the browser fetches a fresh ticket on every attempt and backs off with jitter.
- **No connection-state recovery:** the pub/sub Redis adapter can't replay missed events. After every reconnect the browser fetches what it missed (`?after=<last id>`) and resends what was waiting, with the same clientId, so nothing is stored twice.
- **Presence** is a Redis key with a 60 s TTL, renewed by a ping every 25 s; `last_seen_at` is written at most every 5 minutes.
- **Redis clients:** `ready()` waits for a connect or reconnect in progress (up to 5 s), so requests arriving together right after boot don't fail; shutdown uses `quit()` with a 2 s fallback, so in-flight publishes finish.
- **Web app:** only a 401 that a session renewal can't fix means "signed out"; a 5xx keeps the current state, and the chat list and conversation retry a failed load 1 s, 2 s, 4 s later.
- **Message reports:** the message must be the reported person's, in one of the reporter's matches (open or closed); the report keeps a copy of its text (`message_copy`), so admins see that message only. A message report on someone you already reported (open) adds the message to that report.
- **Admins stay out of the member app (user, 2026-12-13):** no Discover, best match, profile, shots, chat, uploads or reports for an admin. The api answers 403 `members_only` (role from the signed token); the web app sends admins to `/admin` and the homepage shows "Go to dashboard". Notifications stay open to admins.
- **University requests are public (user, 2026-12-13):** a "University not listed? Request it" button on the homepage, no account needed (`POST /universities/requests`, 5 an hour per IP). Admins approve (adds the university and its domain) or reject in Admin › Universities.
- **More in the audit log (user, 2026-12-13):** shots (`shot.sent`), matches (`match.created`), unmatch (`match.ended`), blocks (`user.blocked`) and reports, written in the same transaction as the action; failed requests (`api.request_failed`: 5xx, 403, 429) with the route pattern, status and code, at most once a minute per user (or IP) and route, written after the answer so they never slow or change it. 401s and validation errors are not logged: they are ordinary.
**Revisit when:** the admin messages-per-day chart is wanted, or images in chat come into scope.
