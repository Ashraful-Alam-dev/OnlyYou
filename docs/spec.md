# OnlyYou: spec

A funny, safe dating app for **university students across Bangladesh**. Only people with a verified university email (one of the domains in the `universities` table, D-006) can join. Your address is a **priority preference**: by default you see people near you first (D-022).

What we build and the rules we follow. The commits and their status are in [plan.md](plan.md); the reasons behind choices are in [decision.md](decision.md); the architecture is in [system_design.md](system_design.md).

## Goals
1. A real, fun product for Bangladeshi university students that can be explained end to end in 5 minutes.
2. Real backend problems, solved properly: signed private uploads, OCR in a background job, vector search, WebSockets, cursor pagination, scheduling, caching, rate limiting, moderation and audit.
3. Safety first. A dating app that leaks a phone number or a photo is worse than no app.

## The app
A student signs up with name, university email (the university is found from the email domain), date of birth and (optionally) a phone number. After the email is verified, a **profile ring** (a circle that fills up) guides them to finish their profile. They can upload a PDF (e.g. a CV) and the app reads it with OCR to pre-fill the profile, and upload 1 profile photo + up to 4 extra photos.

They browse people they are interested in (by gender), split into tabs by **objective** (long term · casual · blind date). **Single click** opens the full profile; **double click** "shoots a shot" (sends an *interested* notification). If both people shoot, it is a **match** and chat opens (WebSocket). **Find your best match** runs a semantic search over everyone's profile and preferences, with a funny loading screen. Anyone can **report** anyone. Admins see demography, matches and reports, can suspend or soft delete users, and every admin action is in an **audit log**.

## Features

### 1. Sign up (step 1: the minimum)
| Field | Rule |
|---|---|
| Name | 2–60 chars |
| Email | its domain (or a parent of it, e.g. `student.x.edu` → `x.edu`) must belong to a university in the `universities` table (D-006); verified with a 6-digit email OTP. Unknown domain → "Request my university" form |
| Date of birth | age ≥ 18 (hard rule) |
| Phone | optional; BD format `01[3-9]XXXXXXXX` |
| Password | ≥ 8 chars, argon2id hash (D-005) |

### 2. Profile (step 2: guided by the ring)
| Group | Fields |
|---|---|
| Identity | name, date of birth (age shown, not the date), gender, university (from the email, read-only), department, session (e.g. 2021-22) |
| Address | division (8) and district (64) — shown to others; area/neighbourhood (free text, ≤ 120 chars) with its own visibility, `only_me` by default |
| Photos | 1 profile photo (required for discovery) + up to 4 extra |
| About me | profession, hobbies (tags), bio, random thoughts about life |
| What I want | objective (`long_term` · `casual` · `blind_date`), interested in (genders), age range (min–max), other preferences about partner (free text), **location preference**: `anywhere` · `same_division` (default) · `same_district` · `same_university`, with a priority: `high` (default: strongest ranking factor) or `must` (hard filter) |
| Contact | phone and email, each with a visibility: `only_me` (default) · `matches` · `everyone` |

**Profile ring:** each group has a weight (photos 25, about me 20, what I want 25, identity + address 20, contact 10). The ring shows one coloured arc per group and a funny label ("Rizz level: 72%"). Clicking an empty arc jumps to that section. Discovery needs ≥ 60% and a profile photo, so half-empty profiles don't fill the lists.

### 3. PDF autofill (OCR)
Upload a PDF (≤ 5 MB, ≤ 3 pages). A worker job reads the text layer; if there is none (scanned PDF) it runs OCR. It extracts what it can (name, email, phone, date of birth, department, profession, hobbies, bio) and shows **suggestions** the user accepts or edits field by field. It never overwrites a field silently.

### 4. Photos
Signed upload straight from the browser to **private** storage (the file never passes through the API). Images: jpg/png/webp, ≤ 5 MB. Photos are only shown through signed URLs, and only to signed-in, verified, non-suspended users.

### 5. Discover (lists)
- Shows only people whose gender is in my *interested in* **and** whose *interested in* includes my gender (mutual), whose age is in my range (and mine in theirs), who match my location preference when its priority is `must` (and I match theirs), who are active, not blocked either way, ≥ 60% complete.
- Tabs: Long term · Casual · Blind date. **Cursor-based pagination** (infinite scroll, 20 per page).
- A **Near me** chip (same district / same division / my university) narrows the list; with `high` priority, people near me are shown in their own "Near you" row first.
- Single click → full profile. Double click (double tap on mobile) → "shot" (interest). A visible ❤️ button does the same for accessibility.
- 20 shots per day (resets at midnight, Asia/Dhaka).

### 6. Interests, matches, notifications
- A shot creates a notification that names the sender: "Nusrat shot their shot at you 👀". You can open their profile right away, without shooting back first (D-025); phone, email and area shared with matches only stay hidden until it's mutual.
- Mutual shots → a **match** (a "pair"), both get a realtime notification, chat opens.
- Unmatch and block at any time.

### 7. Find your best match (semantic search)
- Every profile becomes two vectors: **self** (who I am) and **seeking** (what I want).
- Hard filters in SQL (gender, age, objective, blocks, status, and location when its priority is `must`), then rank by how well my *seeking* fits their *self* **and** their *seeking* fits my *self*, plus **location fit (the strongest single factor, D-022)**, hobby overlap and age fit.
- Shows top 10 with a compatibility % and "why" chips (both love football, both long term, …).
- Loading screen: an animated radar over a campus map with rotating funny lines ("Asking Cupid for his CGPA…", "Checking traffic between your districts…").
- Cached for 30 minutes; max 5 fresh searches per hour.

### 8. Chat
WebSocket (Socket.IO). Only between matched users. Text messages, history with cursor pagination, typing indicator, online dot, read receipts. Messages are stored in PostgreSQL.

### 9. Report and block
Report a user, or a message they sent you, with a reason: fake profile · harassment · inappropriate photo · spam · underage · other. 3 open reports from different users in 24 h → the profile is hidden until an admin reviews it.

### 10. Admin panel
- Demography: users by university, division, district, gender, department, session, age group, objective; sign-ups per day.
- University requests: approve (adds the university and its domain) or dismiss.
- Matches (pairs): total, per day. Messages per day: later (D-031).
- Reports: queue, review (dismiss / warn / suspend).
- Suspend a user (until a date, with a reason), lift a suspension.
- Soft delete a user (`deleted_at`), restore within 30 days.
- Audit log: every admin action and security event, read-only, filterable.

## Extra features (accepted, D-018)
| Feature | Where |
|---|---|
| **Rizz level** label on the profile ring | C2 |
| **Hide my campus**: off · my department · my whole university — those people don't see me and I don't see them | C3 (one more SQL condition) |
| **Pause profile** (ghost mode, e.g. exam season): hidden from lists and search, chats stay | C2 setting, C3 filter |
| **Blind date blur**: photos of `blind_date` users are always delivered blurred, also after a match and in chat (D-029, D-031) | C2 URLs |
| **Photo suggestion from PDF**: if the PDF has a face, offer it as the profile photo (Cloudinary face crop) | C3 |
| **Icebreakers** in an empty chat (based on shared hobbies) | C4 |
| **Cupid drop**: daily notification with 3 best matches | C4 scheduler |
| **Birthday ping** to matches | C4 scheduler |
| **Weekly nudge email** for profiles < 60% | C4 scheduler |
| Auto-hide after 3 reports; admins can't read chats | C4 |

## UI rules (D-017)
- **shadcn/ui** (Base UI) for every component; **shadcn-table** for every table (admin users, reports, audit log, demography, job runs).
- **Skeletons**, not spinners: every route has a `loading.tsx` shaped like the real page; every list has skeleton / empty / error states.
- **Animations** with `motion`: page fade/slide, cards entering a list, the profile ring filling, the "It's a match!" burst, the best-match radar, chat bubbles. Respect `prefers-reduced-motion`.
- **Pending states** on every server action (button spinner + disabled) and a `sonner` toast for the result.
- Fun copy everywhere (empty states, errors, loading lines), but plain and clear on safety screens (report, block, suspend).
- Mobile first: discover and chat must work one-handed on a phone.

## Working rules
1. **Ask, don't assume.** Build only what is written here. If something is unclear, stop, list 2–3 options with a recommendation, and wait.
2. **The owner commits.** The assistant runs only read-only git commands. When a commit is done: a handoff (files changed, how to test, commit message), then wait for "committed".
3. **Keep it small.** No repository layer on top of Drizzle, no event bus, nothing "for later".
4. **Log the flow** with the Nest `Logger` at key steps.
5. **Each problem:** Explain → Build the correct version → Test (edge cases too) → Document in `learning.md`.
6. **At each commit:** update `README.md`, `plan.md`, `learning.md`, `decision.md`, and `system_design.md` if a flow changed.

## Stack
| Area | Choice |
|---|---|
| Frontend | Next.js (App Router) + TypeScript + Tailwind v4 + shadcn/ui (Base UI) + shadcn-table + motion + sonner |
| Backend | NestJS + TypeScript (api + worker processes) |
| Database | PostgreSQL on **Neon** + **pgvector** + Drizzle ORM / drizzle-kit |
| Cache, queues, realtime | **Redis Cloud**: cache, rate limits, BullMQ, Socket.IO adapter, presence |
| Jobs | BullMQ (`@nestjs/bullmq`) in the worker |
| Scheduler | `@nestjs/schedule` in the worker; it only adds jobs |
| Files | **Cloudinary**, signed upload from the browser, `type: authenticated` (private) |
| OCR | `unpdf` (text layer) + `tesseract.js` (eng + ben) |
| Embeddings | `@huggingface/transformers` with `Xenova/all-MiniLM-L6-v2`, locally in the worker (no API key, D-009) |
| Realtime | Socket.IO (`@nestjs/websockets`, `@socket.io/redis-adapter`) |
| Email | Brevo transactional email API (plain `fetch`, no SDK) |
| Tests | Jest + supertest against a real test database and Redis prefix |

## Out of scope (for now)
Push notifications, voice/video calls, images in chat, payments/premium, native mobile app, phone OTP.
