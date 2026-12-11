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
| C3 | Uploading files without them touching your server; keeping them private; field-level privacy |
| C4 | CPU-heavy work off the request path; scanned vs text PDFs; idempotent jobs |
| C5 | OFFSET vs keyset pagination; mutual filters; two people liking each other at the same instant |
| C6 | Turning text into vectors; why numbers don't belong in embeddings; ANN index vs exact search; caching an expensive result |
| C7 | WebSockets across several servers; authenticating a socket; duplicate messages on retry |
| C8 | Append-only audit; soft delete vs hard delete; cron jobs that are safe to run twice |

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
