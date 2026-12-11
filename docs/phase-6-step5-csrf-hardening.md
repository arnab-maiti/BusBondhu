# Phase 6 — Step 5: CSRF hardening

Backend-only change. No frontend file was touched. Booking write routes, payment
behavior, GPS, rate limiting and authentication tokens are unchanged.

## What changed

Previously, `requireTrustedOrigin` validated `Origin`/`Referer` only when one of
them was present. A request with **neither** header was always allowed, including
cookie-authenticated calls to `POST /api/auth/refresh` and
`POST /api/auth/logout`. That was the CSRF gap this step closes.

The rule is now:

1. **Canonicalize** — `Origin` and `Referer` are parsed with `new URL()`. Only
   `http:` and `https:` are accepted; user information is rejected. Comparison
   uses the canonical `scheme://host[:port]` against the normalized
   `frontendOrigins` allow-list. Paths, queries and fragments in a Referer are
   harmless; host and port must match exactly.
2. **Conflict check** — if both headers are present and their canonical origins
   differ, the request is rejected. Ambiguous input is never resolved by guessing.
3. **Present header** — must be in the allow-list, otherwise rejected. This is
   the existing behavior, now applied to canonical values.
4. **No header at all** — allowed only when the request carries **no refresh
   cookie**. A cookie is an ambient browser credential, so a cookie-bearing state
   change must prove its origin. Bearer-only API clients have no ambient
   credential and remain compatible.

Every rejection keeps the existing generic response, so no new information is
leaked:

```json
{ "success": false, "message": "Request origin is not allowed" }
```

## Why cookie-aware instead of requiring Origin everywhere

Requiring `Origin` on every request would break legitimate server-to-server
clients that use Bearer tokens and cannot set browser headers. A Bearer token is
not attached automatically by a browser, so classic CSRF does not apply to it.
The strict rule is therefore applied where the ambient credential actually
exists — the refresh cookie — while explicit untrusted headers are still
rejected everywhere the guard is mounted.

Cookie name and trusted origins come from the existing configuration
(`AUTH_COOKIE_NAME`, `FRONTEND_ORIGINS` / `CORS_ORIGIN`). No new environment
variable, dependency or database migration was added.

## Affected routes

The guard is mounted on the same routes as before:

- All `/api/auth/*` routes: register, login, refresh, logout, logout-all,
  forgot-password, reset-password, verify-email, verify-phone (all `POST`).
- `PATCH /api/passengers/me`.
- `POST /api/passengers/me/change-password`.
- `POST /api/passengers/me/verifications/email`.
- `POST /api/passengers/me/verifications/phone`.

Deliberately unchanged:

- Booking write routes (`POST /api/bookings`, confirm, cancel, payments and
  payment verification) — Bearer-authenticated, no ambient cookie.
- Admin-key routes and GPS ingestion — header/API-key authentication.
- `POST /api/payments/webhook` — authenticated by the Razorpay signature over
  the raw body; it is outside the origin guard.

## Client guidance

- Browser clients using the refresh cookie must send `Origin` (or `Referer`)
  matching a configured `FRONTEND_ORIGINS` value on every state-changing auth
  request. Modern `fetch`/XHR does this automatically.
- Server-to-server clients should use `POST /api/auth/login`, then send the
  Bearer token. They do not need `Origin`.
- A legacy client that sends the refresh cookie without `Origin` will now get
  `403`. It must either send a trusted `Origin` or stop using the cookie and use
  Bearer authentication. This is intentional: allowing it would keep the CSRF
  hole open.

## Tests

New suite: `tests/csrf-hardening.test.js`. It covers:

- trusted `Origin` rotates a refresh session; trusted `Referer` with path/query
  works for logout;
- missing headers plus a cookie are rejected on refresh, logout and register,
  without rotating, revoking or creating anything;
- untrusted, conflicting, malformed, `null`, non-HTTP and userinfo origins are
  rejected;
- canonicalization of path/query and case, while host and port must match
  exactly;
- Bearer-only `PATCH /me` and unauthenticated `login` still work without
  `Origin`, while an explicit untrusted `Origin` is still rejected;
- the Razorpay webhook remains outside the origin check.

Existing cookie-jar helpers in `tests/auth.test.js`,
`tests/auth-hardening.test.js` and `tests/refresh-family.test.js` now send a
trusted `Origin` by default so they continue to model a real browser. Explicit
`origin`/`referer` arguments still override that default, so the older CSRF
tests keep their original intent.

All tests run only against the isolated `TEST_DATABASE_URL`; the guard rejects
any non-test database. No development or production database was touched.

## Verification

Actual command output is recorded in the implementation response. Planned
commands:

```bash
npx vitest run tests/csrf-hardening.test.js
npx vitest run tests/auth.test.js tests/auth-hardening.test.js tests/refresh-family.test.js tests/token-compatibility.test.js
npm test
npm run lint
npx prisma validate
```

## Test infrastructure note

Adding this suite exposed a pre-existing fixture-ID collision between
`tests/booking.test.js` and `tests/seats.test.js`. Both used bus `940109` and
trips `940410`/`940411`, while Vitest runs them in parallel against the same
`TEST_DATABASE_URL`; their cleanup interleaved and produced foreign-key errors.
`tests/booking.test.js` now uses bus `940113` and trips `940412`/`940413`.
This is a test-fixture-only change — no route, service or API behavior was
modified. An interrupted run also left orphaned test rows, which were removed
from the isolated test database before the final full-suite run.

## Compatibility and risks

- Valid Bearer-authenticated API calls keep the same behavior and responses.
- Valid browser cookie flows must send a trusted origin; this is standard
  browser behavior and is now enforced server-side.
- A proxy that strips `Origin` will cause cookie-authenticated state changes to
  fail closed. That is the intended security posture.
- No new error message, status code for valid requests, token format, cookie
  attribute or rate-limit policy was introduced.
