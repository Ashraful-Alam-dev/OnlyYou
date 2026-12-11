# OnlyYou 💘

A funny, safe dating app for **university students across Bangladesh**. Sign up with your university email, add where you live (people near you come first), fill your profile ring, shoot your shot with a double click, and chat when it's mutual.

> This file describes the project **as of the latest commit**.

## Current state
C0, C1 and C2 (accounts) are committed. **C3 part A is ready for commit:** PDF autofill works and is tested; discover and best match come next.

## What works
- **API** (`backend`, port 4100): validates every env var at start-up (a bad value exits with code 1); `GET /api/health` checks PostgreSQL, pgvector, Redis and Cloudinary.
- **Worker** (`backend`, no HTTP, `npm run start:worker`): BullMQ queues `mail` (OTP emails via Brevo, 5 retries) and `ocr` (PDF autofill), plus cron in Asia/Dhaka.
- **Database**: 20 tables on Neon with pgvector + citext, including 39 universities (all 8 divisions) whose email domains decide who can join; the database itself rejects under-18 profiles, bad phone numbers, a district without a division, an unknown university, duplicate emails in any case, a match stored twice, and any change to the audit log.
- **Auth (C2)**: sign up with a university email (domain → university; unknown university → request form; gmail etc. refused), 18+ in Dhaka time, 6-digit email OTP via Brevo (HMAC-hashed, 5 tries, resend 1/min), login, forgot/reset password, logout and logout everywhere. Sessions: 15-min access JWT + 7-day rotated refresh token with reuse detection, `HttpOnly; Secure; SameSite=Lax` cookies, Redis deny-list for instant logout, sliding-window rate limits with `Retry-After`, CSRF (Origin check + JSON only), HSTS in production, audit rows for every auth event.
- **Profile (C2)**: `GET/PATCH /api/me/profile` (division → district checked against the 64 districts, age range, session like 2021-22, hobbies as tags), `PATCH /api/me/settings` (phone/email/area visibility, ghost mode, hide my campus), `GET /api/users/:id` through one privacy filter (age not date of birth; phone/email/area only per visibility; 404 for blocked, hidden, paused-to-strangers or suspended; someone who shot at you can be opened without shooting back), profile cache `profile:{id}` (10 min, dropped after each change), the ring total stored on every change.
- **Photos (C2)**: signed upload straight from the browser to private Cloudinary (`type: authenticated`, jpg/png/webp), confirm checks Cloudinary's response signature and the stored size (≤ 5 MB) and format; 1 profile + 4 extra, reorder, delete (the file is deleted too); signed thumb/full URLs (blurred for blind-date profiles) cached 50 min.
- **PDF autofill (C3)**: upload a CV (PDF ≤ 5 MB, signed private upload); the worker reads up to 3 pages (text layer, or OCR with tesseract eng+ben for scans), suggests name, phone, department, profession, hobbies and bio, and offers a face from page 1 as a photo; the user ticks what to keep on `/me/edit`. The PDF is deleted after reading.
- **Seed**: 1 admin (`admin@onlyyou.app`) + 40 students from 12 universities, with addresses and location preferences; passwords are the `SEED_*` values in `backend/.env`.
- **Web** (`frontend`, port 3100): shadcn/ui (Base UI) + shadcn-table + motion; landing page with an animated profile ring; `/signup`, `/verify` (6 boxes, shake on a wrong code, resend countdown), `/login`, `/forgot`, `/reset`, the signed-in `/onboarding` profile ring (tap an arc to jump to that section), `/me/edit` (sections with their own Save, photo grid with drag/arrow reorder and per-tile upload progress) and `/me/settings` (privacy, ghost mode, hide my campus); silent session renewal (`/api/auth/renew`); `/status` page with a shadcn-table, skeleton loading, error retry and toasts; dark mode.
- **Tests**: 61 unit + 84 integration tests against `neondb_test` and Redis (`oy-test:` prefix); email is faked in tests; one photo test uploads a real 1×1 PNG to Cloudinary to prove tampered URLs get 401.

## Planned features
- **Address as a priority preference**: division + district (+ private area); partner location `anywhere` / same division / same district / same university, as a `must` filter or a `high`-priority ranking factor.
- Discover by objective (long term · casual · blind date) with cursor pagination; click = profile, double click = shot.
- Mutual shots → match → real-time chat (WebSocket).
- **Find your best match**: semantic search (pgvector) with a radar loading screen.
- Report, block, unmatch.
- Admin: demography (by university and district too), university requests, pairs, reports, suspend, soft delete, audit log.

## Stack
Next.js · NestJS (api + worker) · PostgreSQL on Neon + pgvector + Drizzle · Redis Cloud (cache, rate limits, BullMQ, Socket.IO adapter) · Cloudinary (private, signed uploads) · tesseract.js · transformers.js · Socket.IO · Jest.
Only Node.js (22+) is installed locally; everything else is hosted.

## Accounts and keys
| Service | Needed? | What to put in `backend/.env` | Free plan | Where |
|---|---|---|---|---|
| **Neon** (PostgreSQL + pgvector) | Yes, **still to do** | `DATABASE_URL`, `TEST_DATABASE_URL` | 0.5 GB | neon.tech → new project `onlyyou`, make 2 databases (`onlyyou`, `onlyyou_test`) |
| **Redis Cloud** | Yes | `REDIS_URL` | 30 MB | **Done**: reused from FeePay; keys prefixed `oy:` so the two apps never collide |
| **Cloudinary** | Yes | `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | 25 credits | **Done**: reused from FeePay; files only under the `onlyyou/` folder |
| **Brevo** (email API) | Yes (email OTP) | `BREVO_API_KEY`, `BREVO_SENDER_EMAIL`, `BREVO_SENDER_NAME` | 300 emails/day | **Done**: key works, sender `2022831006@student.sust.edu` is verified |
| JWT secret | **Done** (generated into `backend/.env`) | `JWT_ACCESS_SECRET` | — | `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"` |
| Embedding model | **No key** | `EMBEDDING_PROVIDER=transformers`, `TRANSFORMER_MODEL=Xenova/all-MiniLM-L6-v2` | — | Downloads from Hugging Face on first worker run (~25 MB quantized) |
| OCR (tesseract.js) | **No key** | — | — | Downloads `eng` + `ben` language data on first run |
| Gemini API | Optional | `GEMINI_API_KEY` | free tier | Only if you switch embeddings (D-009) or add AI PDF reading (D-010) |

URLs: `WEB_ORIGIN=http://localhost:3100` (backend), `API_URL=http://localhost:4100` and `NEXT_PUBLIC_WS_URL=http://localhost:4100` (frontend). No other URLs are needed for local development.

## Run it
1. Env files: `backend/.env` and `frontend/.env.local` already exist (git-ignored). All values are filled in. OnlyYou uses ports **3100** (web) and **4100** (api) so it runs next to FeePay (3000/4000).
2. Database once: `cd backend`, `npm install`, `npm run db:migrate`, `npm run db:seed`.
3. Three terminals: api (`npm run start:dev`), worker (`npm run start:worker:dev`), web (`cd frontend`, `npm install`, `npm run dev`). Keep the worker running: OTP emails and PDF autofill go through it (the first scanned PDF downloads ~20 MB of OCR language data into `backend/.models`).

## Docs
- [docs/spec.md](docs/spec.md): what we build and the rules
- [docs/plan.md](docs/plan.md): commits and their status
- [docs/system_design.md](docs/system_design.md): architecture, flows, database, caching, scheduler, failures
- [docs/decision.md](docs/decision.md): every decision and why
- [docs/learning.md](docs/learning.md): what each problem taught
