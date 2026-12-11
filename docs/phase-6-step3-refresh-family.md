# Phase 6 — Step 3: Scoped refresh-token family revocation

Backend-only change. Rotation, cookie transport, status codes and error
messages are unchanged. No Phase 1–5 API contract was altered.

## Why no `familyId` column

`PassengerSession.replacedBySessionId` already links each rotated session to
its successor. That chain is equivalent token-family tracking, so a new
`familyId` column was **not** added. The change instead indexes the existing
link and walks it:

- forward from the presented session for family revocation;
- backward to the chain root for absolute family expiry.

The only schema change is an additive index.

## Behavior

### Normal rotation

`POST /api/auth/refresh` still rotates the opaque refresh token, sets a new
`HttpOnly` cookie, returns a new session-bound access token, and marks the old
session row revoked with `replacedBySessionId` pointing at the successor.

### Reuse detection

Presenting a revoked/rotated refresh token now revokes **only that rotation
family** — the presented session plus its forward chain. Unrelated sessions
created by a separate login remain active and can still refresh.

`tokenVersion` is no longer incremented on reuse. Access tokens are already
bound to `sid`, so revoking the family's session rows invalidates its access
tokens. `tokenVersion` is still incremented by the explicit all-session
operations: logout-all, password change and password reset.

The response stays `401 { "success": false, "message": "Refresh token has been revoked" }`.

### Safety fallback

Chain walking is capped at 1,000 rows. If a chain cannot be fully walked, the
code falls back to the previous all-session revocation plus a `tokenVersion`
bump. This prevents under-revocation on unusually long legacy chains.

### Expiration

- Per-token expiry still comes from `REFRESH_TOKEN_EXPIRES_IN` (default `30d`).
- A new `REFRESH_FAMILY_MAX_TTL` (default `90d`, must be >= the per-token TTL)
  caps the whole family from the root session's `createdAt`. A rotation inside
  the cap gets `min(now + refresh TTL, family cap)` as its expiry.
- When the cap has passed, refresh returns `401 Refresh token has expired` and
  revokes the family. No new token is issued.

### Cleanup

Expired rows older than a 7-day retention window can be deleted. Revoked rows
that have not expired are deliberately kept so replay detection stays
reliable. Run:

```bash
npm run sessions:cleanup            # dry run, prints eligible count
npm run sessions:cleanup -- --confirm
```

The script targets `DATABASE_URL`. Run it from a trusted environment; the dry
run is the default.

## Concurrency

Every session-mutating path (`refreshSession`, `logoutPassenger`,
`logoutAllSessions`) first resolves the session owner with a non-locking read
and then acquires `SELECT id FROM "Passenger" WHERE id = $id FOR UPDATE`
inside the transaction. The authoritative session read then uses
`FOR UPDATE` on the specific token row. All paths take the locks in the same
order, so two concurrent refreshes for one passenger are serialized:

- same token used twice → one rotation, one reuse rejection;
- two different families → both rotate independently;
- a rotation cannot interleave with a family revocation.

Interactive transactions use a 10-second timeout. No Redis or scheduler is
introduced.

## Migration instructions

Migration: `prisma/migrations/20261118110000_add_session_family_index/migration.sql`

```sql
CREATE INDEX "PassengerSession_replacedBySessionId_idx"
  ON "PassengerSession"("replacedBySessionId");
```

Apply it like any other Prisma migration:

```bash
npx prisma migrate deploy
```

The test harness applies all migrations automatically to `TEST_DATABASE_URL`
during global setup. The development database was **not** migrated as part of
this step. No data backfill, rewrite, drop or truncate is required. Rollback is
a single `DROP INDEX`.

Add to `.env` if you want a non-default family lifetime:

```
REFRESH_FAMILY_MAX_TTL="90d"
```

## Tests

`tests/refresh-family.test.js` (11 tests) covers normal rotation, chain links,
continuous rotation, scoped revocation with an unrelated surviving session,
logged-out token replay, unchanged `tokenVersion` on reuse, concurrent same-token
and cross-family refreshes, expired-token refusal, absolute family expiry and
cleanup dry-run/apply behavior.

Verification performed on the isolated test database:

```
npx vitest run tests/refresh-family.test.js          -> 11 passed
npx vitest run tests/auth.test.js tests/auth-hardening.test.js tests/token-compatibility.test.js -> 61 passed
npm test                                             -> 221 passed (10 files)
npm run lint                                         -> clean
npx prisma validate                                  -> valid
```

## Backward compatibility and risks

- Clients see no change for valid tokens, rotation or error messages.
- A replay now logs out one family instead of every device. That is the
  intended fix; it is strictly a narrower revocation.
- `tokenVersion` no longer changes on reuse (not exposed through the API).
- Cleanup deletes only rows expired for more than 7 days; a replay of a deleted
  token returns `401 Invalid refresh token` instead of the reuse message.
- Long legacy chains (more than 1,000 rotations) still use the old broad
  revocation fallback.
- Per-passenger locking serializes concurrent refreshes for one account.
- No frontend, payment, GPS or Step 8 admin-key code was touched.
