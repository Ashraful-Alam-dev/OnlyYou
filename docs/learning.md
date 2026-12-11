# OnlyYou: learning notes

One section per problem we solve, in my own words where possible. 10–20 lines each.

Template:

```
## Problem: <name> (commit CN)
**The problem:** what goes wrong in real life without this technique.
**The solution:** the technique and why it works.
**Proof:** which tests show it.
**Trade-offs:** what the fix costs.
**Remember:** one-line takeaway.
```

For every job processor, also write: (1) its side effect, (2) what makes a second run change nothing, (3) the test that proves it.

## Problems this project will teach
| Commit | Problem |
|---|---|
| C2 | Verifying an email you don't control; OTP brute force; refresh-token theft |
| C2 | Uploading files without them touching your server; keeping them private; field-level privacy |
| C3 | CPU-heavy work off the request path; scanned vs text PDFs; idempotent jobs |
| C3 | OFFSET vs keyset pagination; mutual filters; two people liking each other at the same instant |
| C3 | Turning text into vectors; why numbers don't belong in embeddings; ANN index vs exact search; caching an expensive result |
| C4 | WebSockets across several servers; authenticating a socket; duplicate messages on retry |
| C4 | Append-only audit; soft delete vs hard delete; cron jobs that are safe to run twice |

---

## Problem: the database as the last line of defence (C1)
**The problem:** validation in the API can be skipped by a bug, a script or a future endpoint. Then an under-18 profile, a duplicate `Rafi@…` / `rafi@…` account or an edited audit row gets in.
**The solution:** rules that must never break live in PostgreSQL: `citext` makes email uniqueness case-insensitive; CHECK constraints for age ≥ 18, phone format, age range, `user_a < user_b` (one row per pair); a trigger makes `audit_logs` append-only (TRUNCATE is still allowed, so tests can reset).
**Proof:** `test/schema-rules.e2e-spec.ts` (6 tests).
**Trade-offs:** errors come back as PostgreSQL messages, so the API must still validate first to give friendly errors; the 18+ CHECK uses `CURRENT_DATE`, so it is checked when a row is written, not re-checked later.
**Remember:** validate in the API for good messages, enforce in the DB for safety.

## Problem: a process that fails but stays half-alive (C1)
**The problem:** with a bad env var, or when port 4000 was already taken by FeePay, the API logged the error but did not exit. A process manager would think it is healthy.
**The solution:** `bootstrap().catch(() => process.exit(1))` in `main.ts` and `worker.ts`; OnlyYou moved to ports 3100/4100.
**Proof:** manual: `BREVO_API_KEY=bad node dist/main` → exit code 1.
**Trade-offs:** none worth mentioning.
**Remember:** if start-up fails, fail loudly and exit.

## Problem: who counts as a university student? (C1)
**The problem:** a rule like "ends with `.edu` or `.ac.bd`" lets in schools, colleges and look-alikes, and still can't tell which university someone is from. A plain "ends with" check also accepts `du.ac.bd.evil.com`-style tricks if written carelessly.
**The solution:** a `universities` table with each university's domains. From the email we list the domain and its parents (`student.x.edu` → `x.edu`) and ask PostgreSQL which university lists any of them (`domains && candidates`, GIN index); the longest match wins. A bare suffix (`ac.bd`) is never listed, and a look-alike's parents never equal a real domain.
**Proof:** `src/common/email-domain.spec.ts`, `test/universities.e2e-spec.ts` (6 accepted, 6 refused).
**Trade-offs:** the list must be maintained and verified; unknown universities go through a request form.
**Remember:** an allow-list you can query beats a clever regex.

## Problem: a 6-digit code is easy to guess (C2)
**The problem:** a code has only 1,000,000 values. Unlimited guesses find it in minutes, and a leaked table of plain SHA-256 hashes is reversed in a second by hashing every code.
**The solution:** each code allows 5 tries, and every try spends one **before** the comparison with one atomic `UPDATE … SET attempts = attempts + 1 WHERE attempts < 5 RETURNING`, so 20 parallel guesses still get 5 in total. A new code makes the old one useless (only the newest counts). The stored value is an HMAC with a server secret, so the table alone reveals nothing. A per-IP limit stops spraying guesses across many emails.
**Proof:** `test/auth.e2e-spec.ts` → "email OTP" (5 wrong tries kill the code, even the right code afterwards; expired; only the hash stored; resend kills the old code).
**Trade-offs:** a user who mistypes 5 times must ask for a new code (1 per minute, 5 per hour).
**Remember:** count the attempt first, then compare — and never store a guessable secret with a plain hash.

## Problem: a stolen refresh token (C2)
**The problem:** a refresh token lives 7 days. If someone copies it (malware, a shared computer), they can stay logged in as you for a week.
**The solution:** rotation — every refresh revokes the token and issues the next one in the same family. The thief and the real user now hold tokens from one family; whoever refreshes second presents a revoked token, and that **reuse** revokes the whole family and writes `auth.refresh_reuse` to the audit log. The token row is locked (`SELECT … FOR UPDATE`) so two refreshes can't both rotate. Two tabs refreshing at the same moment is not theft: within 10 s, while the family still has a live token, the loser gets 409 and retries with the cookie the winner set.
**Proof:** "refresh rotates; a reused old token revokes the whole family", "two parallel refreshes … exactly one succeeds, the session survives".
**Trade-offs:** a thief who replays within the 10 s window gets a 409 instead of tripping the alarm (but no tokens either).
**Remember:** rotate on every use; a token that comes back from the dead means a copy exists.

## Problem: logging out a token you can't recall (C2)
**The problem:** an access JWT is valid until it expires; the server keeps no record of it. "Log out everywhere" or a password reset would leave other devices signed in for up to 15 minutes.
**The solution:** every JWT carries `sid` (its refresh family). Ending a family also writes `revoked-sid:{sid}` to Redis with a TTL equal to the access-token lifetime; the auth guard checks it. After the TTL the token has expired anyway, so the list stays tiny.
**Proof:** "logout ends this session only; logout-all ends every session at once", "reset … ends every session".
**Trade-offs:** one Redis lookup per authenticated request; Redis down → 503 (fail closed).
**Remember:** short-lived tokens + a short-lived deny-list = instant logout without a session table lookup.

## Problem: another website acting with your cookies (CSRF) (C2)
**The problem:** cookies go with every request to our site, even one started by a page on evil.com.
**The solution:** three layers. `SameSite=Lax` keeps cookies off cross-site POSTs; the api refuses any state-changing request whose `Origin` isn't our web app; and bodies must be JSON, which an HTML form can't send (a cross-site `fetch` with JSON needs a CORS preflight we never approve).
**Proof:** "CSRF" tests: foreign `Origin` → 403, form-encoded POST → 415, own `Origin` passes.
**Trade-offs:** if the api ever moves to another site, this becomes `SameSite=None` + a CSRF token (D-020).
**Remember:** don't rely on one CSRF defence; each layer covers another's gap.

## Problem: rate limits that leak at the edges (C2)
**The problem:** a fixed window ("5 per clock quarter-hour") lets 5 tries at 10:14:59 and 5 more at 10:15:00 — 10 in two seconds.
**The solution:** a sliding-window log in Redis: one sorted-set entry per allowed hit, scored by time; old entries are trimmed, then the count is compared, all inside one Lua script so parallel requests can't both read "4". The 429 carries `Retry-After` from the oldest entry.
**Proof:** "6th login in 15 min from one IP for one email → 429 with Retry-After".
**Trade-offs:** one sorted-set member per hit (fine at these limits); Redis down → 503.
**Remember:** a limit should hold for every window-sized period, not just clock-aligned ones.

## Problem: uploads that never touch your server, and stay private (C2)
**The problem:** sending photos through the api wastes its bandwidth and memory, and a public CDN link can be guessed, shared, or edited (remove `e_blur` and the blind-date photo is clear).
**The solution:** three signatures. (1) The api signs the upload form (`public_id`, `type=authenticated`, `allowed_formats`, `timestamp`), so the browser can't rename the file, make it public or send a gif; Cloudinary refuses a changed field with 401. (2) Cloudinary signs its answer with our secret (`sha1(public_id&version + secret)`); the api checks it in constant time, then asks Cloudinary's Admin API what was really stored (size ≤ 5 MB, format, private) before it writes a `photos` row. (3) Every delivery URL is signed, and the signature covers the transformation, so a URL with the blur, size or crop changed is a 401.
**Proof:** "a forged signature is rejected", "a 20 MB file is rejected and deleted", "5 photos … a 6th is refused at sign and at confirm", and the live test "signed URLs load; unsigned, tampered and un-blurred URLs get 401" (real Cloudinary, including a forged `type=upload` form → 401).
**Trade-offs:** free-plan signed URLs never expire (D-004); deleting the file is what kills them. Images go to the browser with `next/image unoptimized`, so private photos never sit in the web server's image cache.
**Remember:** sign the request, verify the response, then check the stored object; never trust the browser's description of a file.

## Problem: one privacy filter, not one per endpoint (C2)
**The problem:** every endpoint that shows a user can leak the phone number in its own way; one forgotten field is enough.
**The solution:** a cached read model per user (`profile:{id}`, 10 min, dropped after each commit) holds everything, and one pure function `toPublicProfile(model, relation)` builds what a `self` / `match` / `stranger` may see: age not date of birth, phone/email/area only if their visibility allows, never settings. Hidden values are absent, not `null`. Privacy runs after the cache read, so the cached object is never sent as is. A blocked, hidden, suspended or paused (for strangers) profile is a 404, never a 403, so nobody can tell it from a missing one.
**Proof:** unit tests on `toPublicProfile` (visibility matrix, no `dob`), and the integration tests "phone only_me … never", "phone matches: only the match sees it (the cache is dropped after the change)".
**Trade-offs:** the relation (match? blocked?) is two small queries per view, never cached, because it changes per viewer.
**Remember:** privacy is a function of (data, viewer), applied in exactly one place.

## Problem: swapping two rows under a UNIQUE index (C2)
**The problem:** photos have `UNIQUE (user_id, position)`. Reordering with UPDATEs (`A→1, B→0`) fails halfway: PostgreSQL checks a plain unique index row by row, so the first UPDATE collides with the row that hasn't moved yet. A `CHECK position BETWEEN 0 AND 4` also rules out the "park it at 99" trick.
**The solution:** inside one transaction, lock the user's profile row (`FOR UPDATE`, so two reorders or uploads take turns), delete the user's photo rows and re-insert them with the new positions and the same ids. Deleting a photo uses the same path, so positions stay 0..n-1 and the next photo becomes the profile photo.
**Proof:** "reorder and delete keep positions 0..n-1; deleting the profile photo promotes the next".
**Trade-offs:** at most 5 rows per user, so delete + insert is cheap. A `DEFERRABLE` unique constraint would also work, but needs a migration for no gain here.
**Remember:** a unique index is checked per row, not per statement, unless the constraint is deferrable.

## Problem: "all fields optional" DTOs that silently send `undefined` (C2)
**The problem:** with TypeScript's class fields (ES2022 target), every declared DTO property exists on the instance as `undefined`, even if the client didn't send it. Spreading the DTO over the stored row wiped fields, and "not sent" looked like "clear it".
**The solution:** keep only the keys the client actually sent before merging; `null` (or an empty text box) means "clear", absent means "keep". Rules that need the stored row (district belongs to division, age range, a new division drops the old district) run on the merged result inside the transaction.
**Proof:** "an empty text clears a field; a new division drops the old district", and the 422 cases (`district_not_in_division`, `age_range`, `session`).
**Remember:** for PATCH, separate "absent" from "null" explicitly.

## Note for C4: the audit log blocks hard deletes (C2 finding)
`audit_logs.actor_id` is `ON DELETE SET NULL`, and SET NULL is an UPDATE, which the append-only trigger refuses. So `DELETE FROM users` fails for anyone with an audit row. That fits the plan (the 30-day job anonymises the profile and keeps audit and reports), but the C4 purge must anonymise, never delete the `users` row.

## Problem: a job queue that can lose or double a job (C3)
**The problem:** the api writes `pdf_imports` and then adds the BullMQ job. If it crashes between the two, the row waits forever; if the browser retries confirm, the same PDF could be read twice.
**The solution:** the job id is derived from the row (`pdf-<import id>`), so adding it twice is a no-op, and a repeated confirm returns the existing import. The job is added *after* the transaction commits, so the worker never gets an id it can't find. A reconciler (at worker start, then every 5 min) re-adds jobs for rows stuck in `queued`/`running`, and gives up after 3 runs. PostgreSQL keeps the status and the error, so Redis can delete finished jobs at once.
**Proof:** "confirm queues exactly one job…" (a second `add` with the same id leaves one job), "a retried confirm returns the same import, no second job", "a failed last try marks the import failed".
**Trade-offs:** a lost job waits up to 5 minutes before it is re-queued.
**Remember:** the database is the truth; the queue is a doorbell. Make the doorbell safe to ring twice.

## Problem: reading a CV without keeping it (C3)
**The problem:** a CV holds phone, address and often a photo. Keeping it "just in case" is a liability, and PDF delivery is blocked by Cloudinary on new accounts.
**The solution:** the worker downloads the PDF through Cloudinary's signed Admin API link (valid 10 min), reads the text layer with `unpdf`, and if there is almost none (< 50 chars: a scan) asks Cloudinary to render pages 1–3 as PNG and runs `tesseract.js` (eng+ben) on them. Only field names go to the log, never values. When the suggestions are saved, the PDF is deleted.
**Proof:** live check (scanned PDF → page PNG 200 → OCR in ~2 s → name, phone, department, hobbies), "no face: the copy is deleted…" (PDF upload row `deleted`), "only the first 3 pages are read".
**Trade-offs:** the user can't re-run autofill on the same file; they upload it again.
**Remember:** keep the result, not the document.

## Problem: paging a list that grows while you scroll (C3)
**The problem:** `OFFSET 20` pages shift when someone signs up mid-scroll (a repeat or a skip), and get slower the deeper you go.
**The solution:** keyset paging on `(created_at, user_id)`: the cursor is the last row's pair and the next page is `WHERE (created_at, user_id) < (cursor)`. Two traps: the `created_at` in the cursor is PostgreSQL's own text (`created_at::text`), because a JS `Date` drops the microseconds and the next page would repeat or skip rows; and `user_id` breaks ties (one `INSERT` of many rows gives them all the same `now()`).
**Proof:** "100 users paged with 20 inserts in between: no duplicates, no gaps" (the test inserts each batch in one statement, so ties are real).
**EXPLAIN** (20,000 generated profiles on `neondb_test`, in a transaction rolled back; ~1/6 match the viewer):

| | first page | page 11 (cursor) |
|---|---|---|
| with `profiles_discover_idx` | bitmap index scan, 1,706 index rows → 6.9 ms | 1,505 index rows → 7–13 ms |
| index dropped | seq scan of all 20,000 profiles → 9.6 ms | seq scan → 8.6–10 ms |

The index narrows the profile read to one objective + gender slice, and page 11 costs the same as page 1 (no OFFSET). The plan still joins every match (~800) to photos/users, then keeps the top 21 with a heap sort, because the most selective filters (date of birth, `interested_in`, their age range) are not in the index. At this size both are under 15 ms; the gain grows with the table.
**Trade-offs:** no "jump to page 7"; a cursor is only good for the same filters.
**Remember:** a cursor must carry the exact sort key, at full precision, plus a unique tie-breaker.

## Problem: two mutual shots at the same moment (C3)
**The problem:** X shoots Y while Y shoots X. Under READ COMMITTED each transaction can miss the other's uncommitted row, so nobody gets a match.
**The solution:** `pg_advisory_xact_lock(hashtext(least || greatest))` first: the second transaction waits, then sees the first one's row. `UNIQUE (user_a, user_b)` with `user_a < user_b` makes a second match row impossible anyway. The daily limit is a Redis `INCR` with `EXPIREAT` Dhaka midnight; a repeated shot is answered before the counter, so it costs nothing.
**Proof:** "two simultaneous mutual shots make exactly one match" (5 pairs, both requests in parallel), "the 21st is a 429".
**Remember:** a UNIQUE index stops duplicates; only a lock makes both sides see each other.

## Problem: vector search plus WHERE filters returns too few rows (C3)
**The problem:** an HNSW index walks the graph and returns the `ef_search` (default 40) nearest rows; the `WHERE` filters (gender, age, blocks, location `must`…) run after it. With strict filters, "the 200 nearest who pass the filters" can come back as 3 rows.
**The solution:** pgvector 0.8's iterative scan: `SET LOCAL hnsw.iterative_scan = relaxed_order` and `hnsw.ef_search = 200` in the query's transaction, so the index keeps walking until enough rows pass the filters. `relaxed_order` may return them slightly out of order; that's fine because the rerank in TypeScript sorts them anyway. Age, gender, objective and location never go into the vectors: they are SQL filters and score terms (models are bad at numbers and places).
**Proof:** "hard filters hold even when every vector is identical" (8 people who must not appear, 2 who must), "with equal vectors: same district > same division > another division".
**Remember:** an approximate index answers "nearest", not "nearest that also passes my filters", unless you tell it to keep looking.

## Problem: don't embed on every keystroke-save (C3)
**The problem:** a bio saved three times in a minute would run the model three times, and a photo change (which also bumps `profiles.updated_at`) would run it for nothing.
**The solution:** the api only queues a job for fields that go into the texts, with BullMQ deduplication in debounce mode (`ttl: 30 s, extend, replace`, plus a 30 s delay): the next edit replaces the waiting job. The job reads the profile when it runs, so the latest text wins. The worker hashes model + texts (`source_hash`) and skips the model when nothing changed, only marking the row fresh for the reconciler.
**Proof:** "a bio edit queues one debounced job and embeds once; no edit, no embed".
**Remember:** debounce the queue, and make the job itself cheap to run twice.

## Problem: onnxruntime in Jest: "A float32 tensor's data must be type of Float32Array" (C3)
**The problem:** Jest runs each test file in its own VM realm. onnxruntime-node (under transformers.js) creates typed arrays in the host realm, and `instanceof Float32Array` in the test realm says no.
**The solution:** the one test file that runs the real model uses `test/onnx-environment.cjs` (a `@jest-environment` docblock): a node environment that shares the host's typed-array classes. The worker runs outside Jest and needs none of this.
**Remember:** "X must be a Float32Array" when it clearly is one means two realms.
