# Phase 6.1 — Authentication and Booking Hardening

Phase 6.1 closes the highest-priority gaps left after Phase 6 while preserving
all Phase 1–6 behaviour. It is backend-only and does **not** start Phase 7:
payment integration, webhooks, notifications, refunds, ticketing and passenger
booking confirmation remain out of scope.

## Summary of changes

- Passenger booking history endpoint with pagination and status filtering.
- Access-token revocation through a passenger `tokenVersion` claim plus live
  session checks.
- Refresh tokens moved from JSON transport to `HttpOnly` cookies.
- Origin/Referer allow-list checks (CSRF defence) on state-changing routes.
- Email provider abstraction with an honest "not delivered" result by default.
- Email and phone verification foundation with hashed, expiring, single-use,
  atomically consumed tokens.
- Stronger login rate limiting without permanent account lockout.

## Passenger booking history

`GET /api/passengers/me/bookings`

Requires `Authorization: Bearer <accessToken>`. The passenger ID is taken only
from the authenticated middleware; query and body values are ignored.

Query parameters:

| Parameter | Default | Rules                          |
| --------- | ------- | ------------------------------ |
| `page`    | `1`     | Positive integer               |
| `limit`   | `10`    | Integer between `1` and `50`   |
| `status`  | none    | `PENDING`, `CONFIRMED`, `EXPIRED` or `CANCELLED` (case-insensitive) |

Response:

```json
{
  "success": true,
  "data": {
    "bookings": [],
    "pagination": {
      "page": 1,
      "limit": 10,
      "total": 0,
      "totalPages": 0
    }
  }
}
```

- Ordering is `createdAt DESC, id DESC`, so pagination is stable when bookings
  share a timestamp.
- Each booking includes trip details (trip, bus and route), seat details and the
  booking lifecycle fields already exposed by the booking API.
- Only bookings whose `passengerId` matches the authenticated passenger are
  returned. Other passengers' bookings are never included.
- Booking detail and cancellation ownership rules from Phase 6 are unchanged.
- Booking confirmation through the passenger API still returns `403` with the
  payment-verification message; Phase 7 owns that boundary.

## Access-token revocation

Access tokens now carry `ver`, the passenger's current `tokenVersion`. On every
authenticated request the middleware:

1. Verifies the JWT signature, issuer, audience, expiry and type.
2. Loads the `sid` session and rejects it if missing, revoked or expired.
3. Loads the passenger and rejects missing/inactive accounts.
4. Rejects the token when `ver` differs from the passenger's `tokenVersion`.

This means individual logout revokes that session's access token immediately
because the session row is checked on each request.

`tokenVersion` is incremented on:

- Logout from all devices (`POST /api/auth/logout-all`).
- Password change (`POST /api/passengers/me/change-password`). The current
  refresh session is kept, but all previously issued access tokens stop working.
- Successful password reset (`POST /api/auth/reset-password`).
- Refresh-token reuse detection.
- Refreshing an inactive account.

No Redis or extra infrastructure is used. The per-request cost is one indexed
session lookup joined to the passenger.

## Refresh-token cookie transport

Refresh tokens are no longer accepted from or returned in JSON. They are stored
in an `HttpOnly` cookie.

| Attribute  | Value                                                        |
| ---------- | ------------------------------------------------------------ |
| Name       | `bb_refresh` (`AUTH_COOKIE_NAME`)                             |
| Path       | `/api/auth` (`AUTH_COOKIE_PATH`)                              |
| `HttpOnly` | always                                                        |
| `Secure`   | `AUTH_COOKIE_SECURE`; defaults to `true` in production        |
| `SameSite` | `AUTH_COOKIE_SAME_SITE`; default `lax`                        |
| `Domain`   | `AUTH_COOKIE_DOMAIN` if set                                   |
| `Max-Age`  | Matches `REFRESH_TOKEN_EXPIRES_IN`                            |

The cookie is set on registration, login and refresh, and cleared on logout,
logout-all, failed refresh and password reset. Raw refresh tokens are never put
in a response body and are never logged; the database stores only SHA-256 hashes.

Production startup rejects `AUTH_COOKIE_SECURE=false` and rejects
`SameSite=None` without `Secure`.

### Frontend integration requirements

The browser frontend must:

- Send auth requests with credentials, for example
  `fetch(url, { method: "POST", credentials: "include" })`.
- Not read, store or forward the refresh token; it is `HttpOnly` and scoped to
  `/api/auth`.
- Keep the access token in memory and send it as
  `Authorization: Bearer <accessToken>`.
- Call `POST /api/auth/refresh` without a request body when the access token
  expires, then retry the original request once.
- Handle `401` by clearing local auth state; `403 Request origin is not allowed`
  indicates a misconfigured frontend origin.
- Serve the frontend from one of the `FRONTEND_ORIGINS` values; cross-site
  cookies require the appropriate `SameSite`/`Secure` configuration.

## CSRF protection

`src/middleware/csrf.middleware.js` canonicalizes the request `Origin`, falling
back to the `Referer` origin, and compares it against `FRONTEND_ORIGINS`
(falling back to `CORS_ORIGIN`). Invalid, untrusted or conflicting headers are
rejected with:

```json
{ "success": false, "message": "Request origin is not allowed" }
```

Requests that carry the refresh cookie must send a trusted `Origin` or
`Referer`. A request with neither header and a refresh cookie is rejected, so a
cookie-authenticated state change cannot bypass the check. Bearer-only API
clients send no refresh cookie and remain compatible without these headers.

The guard is applied to:

- Every `/api/auth/*` route (register, login, refresh, logout, logout-all,
  forgot/reset password, verify-email, verify-phone).
- State-changing passenger routes (`PATCH /me`, change-password and verification
  requests).

Notes:

- Full Step 5 behavior and migration guidance:
  `docs/phase-6-step5-csrf-hardening.md`.
- CORS is configured with an explicit allow-list and `credentials: true`; it is
  not relied on as the CSRF defence.
- GPS ingestion uses its existing API-key authentication and is not affected.

## Email provider foundation

`src/services/email/` contains:

- `index.js` — the provider-neutral delivery interface.
- `templates.js` — password-reset and verification templates.
- `providers/noop.provider.js` — safe default; reports that delivery is not
  configured and never logs message contents or tokens.
- `providers/resend.provider.js` — minimal HTTPS adapter (no SDK).

Configuration:

| Variable                 | Notes                                              |
| ------------------------ | -------------------------------------------------- |
| `EMAIL_PROVIDER`         | `none` (default) or `resend`                        |
| `EMAIL_FROM`             | Sender, required for `resend`                       |
| `EMAIL_PROVIDER_API_KEY` | API key, required for `resend`; never logged        |
| `EMAIL_RESET_URL`        | Base URL for reset links                            |
| `EMAIL_VERIFICATION_URL` | Base URL for verification links                     |

Behaviour:

- With `EMAIL_PROVIDER=none`, reset and verification requests are accepted, but
  responses explicitly state that no email was sent and
  `deliveryConfigured: false` / `delivered: false`.
- Provider failures return `delivered: false` with a non-secret reason. The API
  never claims delivery succeeded when it did not.
- Reset and verification tokens are never logged or returned in development or
  production responses. In `NODE_ENV=test` only, tokens are returned so tests can
  exercise the flow.
- `validateEmailConfig()` runs at server startup and fails fast for an unknown
  provider or missing `resend` credentials.

## Email and phone verification

Model: `PassengerVerificationToken`.

| Field         | Notes                                         |
| ------------- | --------------------------------------------- |
| `channel`     | `EMAIL` or `PHONE`                            |
| `tokenHash`   | Unique SHA-256 hash; the raw token is not stored |
| `expiresAt`   | `VERIFICATION_TOKEN_EXPIRES_IN`, default `24h` |
| `consumedAt`  | Set when consumed or replaced                  |

Request a token:

- `POST /api/passengers/me/verifications/email`
- `POST /api/passengers/me/verifications/phone`

Both require passenger authentication. Requesting a new token marks all previous
unconsumed tokens for the same passenger and channel as consumed. If the target
is already verified, the response reports `alreadyVerified: true` and issues no
new token. Requesting verification never marks anything as verified.

Submit a token:

- `POST /api/auth/verify-email` with `{ "token": "bbrv_..." }`
- `POST /api/auth/verify-phone` with `{ "token": "bbrv_..." }`

Consumption runs in a transaction with a `FOR UPDATE` row lock. The token must
exist, be unconsumed, be unexpired, match the requested channel and belong to an
active passenger. Only then is the corresponding `emailVerifiedAt` or
`phoneVerifiedAt` set. Reuse and expired tokens return
`400 Invalid or expired verification token`.

Delivery:

- Email tokens use the configured email provider.
- No SMS provider exists. Phone verification requests report
  `delivered: false` and state that no SMS was sent. The backend token workflow
  is ready for a future SMS adapter.
- Email changes remain blocked on the profile endpoint until a verified
  email-change flow is implemented.

## Rate limiting and account protection

Existing `express-rate-limit` utilities are reused. Production limits:

| Endpoint group                         | Limit          |
| -------------------------------------- | -------------- |
| Registration                           | 10 / 15 min    |
| Login (failed attempts only)           | 20 / 15 min    |
| Refresh                                | 60 / 15 min    |
| Forgot password                        | 5 / 15 min     |
| Reset password submit                  | 10 / 15 min    |
| Verification request                   | 5 / 15 min     |
| Verification submit                    | 10 / 15 min    |
| Change password (failed attempts)      | 10 / 15 min    |

Login and change-password use `skipSuccessfulRequests`, so normal successful
requests do not consume the failed-attempt budget and a legitimate user cannot be
permanently locked out by their own activity. Change-password is additionally
keyed per passenger and backed by a shared PostgreSQL counter so concurrent
requests cannot bypass it. Errors remain generic and do not reveal whether an
email exists. GPS rate limiting is separate and unchanged.

## Database migration

Migration: `prisma/migrations/20261107140000_add_auth_hardening/migration.sql`.

- Adds `Passenger.tokenVersion` (default `0`), preserving existing passengers.
- Adds the `VerificationChannel` enum.
- Adds `PassengerVerificationToken` with a foreign key to `Passenger`
  (`ON DELETE CASCADE`).
- Adds unique/index coverage for token lookup, passenger/channel queries and
  expiry.

No tables are dropped or truncated and existing bookings and passengers are
preserved. The development database is not reset; tests apply migrations only to
`TEST_DATABASE_URL`.

## Environment variables added

See `.env.example` for placeholders. New variables:

`FRONTEND_ORIGINS`, `VERIFICATION_TOKEN_EXPIRES_IN`, `AUTH_COOKIE_NAME`,
`AUTH_COOKIE_PATH`, `AUTH_COOKIE_SAME_SITE`, `AUTH_COOKIE_SECURE`,
`AUTH_COOKIE_DOMAIN`, `EMAIL_PROVIDER`, `EMAIL_FROM`,
`EMAIL_PROVIDER_API_KEY`, `EMAIL_RESET_URL`, `EMAIL_VERIFICATION_URL`.

`DATABASE_URL` and `TEST_DATABASE_URL` remain separate; `TEST_DATABASE_URL` is
required and is never inferred from `DATABASE_URL`.

## Testing

Focused suite: `npx vitest run --root . tests/auth.test.js tests/auth-hardening.test.js`.

`tests/auth-hardening.test.js` covers booking history, token revocation, cookie
security, CSRF origin checks, and the email/verification foundation against the
dedicated test database. Test-only fixture data lives in `@phase6-1.test` and on
fixture bus/trip IDs `940111` / `940430` / `940431`; it never touches the
development database.

## Remaining limitations

- SMS delivery is not implemented; phone verification tokens have no delivery
  channel yet.
- Email delivery requires a configured provider; the default safely reports that
  nothing was sent.
- Email change is still blocked pending a verified change workflow.
- No account lockout beyond rate limiting.
- Booking confirmation remains unavailable to passengers until Phase 7 payment
  verification exists.
- No notifications, refunds, ticketing or payment functionality is implemented.

## Phase boundary

Phase 6.1 stops at authentication and booking hardening. Phase 7 (payment
verification, confirmation, webhooks) has **not** been started.
