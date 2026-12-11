# Phase 6 — Step 4: Change-password rate limiting

Backend-only change. Login, refresh, booking, payment and GPS rate limiting are
unchanged. No frontend file was touched.

## Why this differs slightly from the Step 4 plan

The approved Step 4 plan proposed an in-memory limiter with no migration. Your
additional condition required an atomic mechanism that concurrent requests and
multiple Node processes cannot bypass. An in-memory `MemoryStore` is only
per-process, so this implementation uses a shared PostgreSQL counter instead.

The change is still additive and isolated:

- one new table, `PasswordChangeRateLimit`;
- one new limiter, used only by `POST /api/passengers/me/change-password`;
- no existing limiter policy, status code or message was changed.

## Behavior

`POST /api/passengers/me/change-password` now allows at most **10 failed
current-password attempts per passenger in a 15-minute window**. The next
failed attempt returns:

```json
{
  "success": false,
  "message": "Too many change-password attempts. Please try again later."
}
```

Successful changes do **not** consume the budget. The limiter uses
`skipSuccessfulRequests: true` and treats validation errors (HTTP 400) as
non-counting too; only incorrect-current-password (401) and blocked (429)
responses consume it.

The limiter is mounted after both guards:

1. `requirePassengerAuth` — unauthenticated requests still get the existing 401.
2. `requireTrustedOrigin` — invalid-Origin requests still get the existing 403.
3. `changePasswordLimiter`.
4. `changePasswordController`.

So rejected auth/origin requests never consume the password-attempt budget.

## Atomicity and expiry

`src/middleware/passwordChangeRateLimit.store.js` implements the
`express-rate-limit` Store interface with raw PostgreSQL queries. The counter
is advanced with one `INSERT ... ON CONFLICT DO UPDATE` statement:

```sql
ON CONFLICT ("key") DO UPDATE
SET "totalHits" = CASE
      WHEN "PasswordChangeRateLimit"."resetTime" <= $now THEN 1
      ELSE "PasswordChangeRateLimit"."totalHits" + 1
    END,
    "resetTime" = CASE
      WHEN "PasswordChangeRateLimit"."resetTime" <= $now THEN $resetTime
      ELSE "PasswordChangeRateLimit"."resetTime"
    END
```

Because the read-modify-write happens inside a single atomic SQL statement,
concurrent requests cannot both observe the same old count. The database store
is shared across Node processes, so clustering does not bypass the limit.

Each key is `password-change:<passengerId>`, so one passenger cannot block
another. `resetTime` is set to first-attempt time + 15 minutes. An expired row
is treated as a fresh window on the next attempt, and a startup/periodic cleanup
deletes expired rows. There is no account lockout and no permanent counter.

Store errors are **not** allowed to pass through (`passOnStoreError: false`):
if the counter cannot be updated, the request fails closed with the existing
generic 500 handler instead of silently skipping the security check.

## Headers

`standardHeaders: "draft-8"` is used, consistent with the existing auth
limiters. Blocked responses include:

- `RateLimit: "change-password"; r=0; t=...`
- `RateLimit-Policy: "change-password"; q=10; w=900; pk=...`
- `Retry-After: <seconds>`

Legacy `X-RateLimit-*` headers are disabled for this limiter.

## Configuration

New environment variable in `.env.example`:

```
CHANGE_PASSWORD_RATE_LIMIT=10
```

Valid range is 1–100. It is read lazily through `getAuthConfig()` in the limiter's
`limit` callback because `server.js` loads `dotenv.config()` after static module
imports are evaluated. Invalid values fail fast through the existing
`validateAuthConfig()` startup check. The 15-minute window is intentionally
fixed and aligned with the other auth policies.

## Migration

Migration:
`prisma/migrations/20261118120000_add_password_change_rate_limit/migration.sql`

It creates the `PasswordChangeRateLimit` table and an index on `resetTime`.
No existing table is altered, dropped or truncated; no data backfill is needed.

```bash
npx prisma migrate deploy
```

The test harness applies all migrations automatically to `TEST_DATABASE_URL`
during global setup. The development database was not migrated as part of this
step. Rollback is a single `DROP TABLE "PasswordChangeRateLimit";`.

## Tests

`tests/change-password-rate-limit.test.js` covers:

- 10 failed attempts followed by a 429 with the exact JSON body;
- draft-8 `RateLimit`, `RateLimit-Policy` and `Retry-After` headers;
- successful changes not consuming the failed-attempt budget;
- per-passenger isolation;
- unauthenticated requests staying on the existing 401;
- invalid-Origin requests staying on the existing 403;
- 12 concurrent attempts producing exactly 10 controller responses and 2
  blocks, proving atomic enforcement;
- automatic window expiry by moving `resetTime` into the past.

All fixtures use `@phase6-step4.test` and are removed after the suite. Tests run
only against the isolated `TEST_DATABASE_URL`; the environment guard rejects any
non-test database.

## Verification

Actual command output is recorded in the implementation response. Planned
commands:

```bash
npx vitest run tests/change-password-rate-limit.test.js
npx vitest run tests/auth.test.js tests/auth-hardening.test.js tests/token-compatibility.test.js tests/refresh-family.test.js
npm test
npm run lint
npx prisma validate
```

## Compatibility and risks

- Valid password changes keep the same 200 response and cookie behavior.
- Existing sessions are still revoked and `tokenVersion` is still incremented
  by the service exactly as before.
- Only the 11th and later failed attempts in a window see a new 429.
- A passenger with a stolen but valid access token can still consume that
  passenger's own budget; this is intended and does not affect other users.
- The counter table grows only with passengers who have failed attempts;
  expired rows are cleaned automatically.
- No login, refresh, booking, payment or GPS behavior was modified.
