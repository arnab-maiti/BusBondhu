# Phase 6 — Passenger Authentication and Profile Management

Phase 6 adds passenger accounts, short-lived access tokens, rotating refresh
sessions, profile management, password reset, and booking ownership enforcement.

This phase is backend-only. It does **not** include payment processing. Booking
confirmation remains a trusted backend lifecycle operation reserved for payment
verification in Phase 7.

## Passenger model

`Passenger`:

| Field              | Type        | Notes                                        |
| ------------------ | ----------- | -------------------------------------------- |
| `id`               | `Int`       | Primary key                                  |
| `fullName`         | `String`    | Trimmed and whitespace-normalized            |
| `email`            | `String`    | Unique, stored lowercase                     |
| `phone`            | `String`    | Unique, stored in canonical form             |
| `passwordHash`     | `String`    | bcrypt hash; never returned by any API       |
| `isActive`         | `Boolean`   | Inactive accounts cannot log in              |
| `emailVerifiedAt`  | `DateTime?` | Set only by the Phase 6.1 verification flow  |
| `phoneVerifiedAt`  | `DateTime?` | Set only by the Phase 6.1 verification flow  |
| `tokenVersion`     | `Int`       | Bumped to revoke outstanding access tokens   |
| `createdAt`        | `DateTime`  | Automatically managed                        |
| `updatedAt`        | `DateTime`  | Automatically managed                        |

Phase 6.1 adds the verification workflow and access-token versioning. See
[`phase-6.1-auth-hardening.md`](./phase-6.1-auth-hardening.md) for the current
contract.

`PassengerSession`:

| Field                  | Type        | Notes                                   |
| ---------------------- | ----------- | --------------------------------------- |
| `id`                   | `Int`       | Primary key                             |
| `passengerId`          | `Int`       | Cascades when a passenger is deleted    |
| `refreshTokenHash`     | `String`    | Unique SHA-256 hash of the opaque token |
| `expiresAt`            | `DateTime`  | Session expiry                          |
| `revokedAt`            | `DateTime?` | Set on rotation, logout or reset        |
| `replacedBySessionId`  | `Int?`      | Rotation tracking                       |
| `createdAt`            | `DateTime`  | Automatically managed                   |
| `updatedAt`            | `DateTime`  | Automatically managed                   |

`PasswordResetToken`:

| Field         | Type        | Notes                                   |
| ------------- | ----------- | --------------------------------------- |
| `id`          | `Int`       | Primary key                             |
| `passengerId` | `Int`       | Cascades when a passenger is deleted    |
| `tokenHash`   | `String`    | Unique SHA-256 hash of the reset token  |
| `expiresAt`   | `DateTime`  | Reset token expiry                      |
| `usedAt`      | `DateTime?` | Supports single-use enforcement         |

`Booking.passengerId` now has an optional relation to `Passenger` with
`ON DELETE SET NULL`, preserving booking history if an account is removed.

Migration: `prisma/migrations/20261107130000_add_passenger_auth/migration.sql`.

## Password hashing

- Library: `bcryptjs` (bcrypt implementation, no native build step).
- Cost: `PASSWORD_HASH_COST`, default `12`; allowed range `10–15`.
- Passwords are validated before hashing: 8–128 characters, no spaces, at least
  one uppercase, lowercase, digit and symbol, and not in a small common-password
  list.
- Plain-text passwords are never stored, logged, or returned.
- Login always performs a bcrypt comparison, including for unknown emails, to
  reduce account-enumeration timing differences.

## Token strategy

### Access token

- JWT signed with `HS256` using `JWT_ACCESS_SECRET`.
- Claims: `sub` (passenger ID), `sid` (session ID), `ver` (passenger token
  version), `type: "access"`, `iss`, `aud`, `exp`.
- Configurable lifetime: `JWT_ACCESS_EXPIRES_IN`, default `15m`.
- Issuer/audience: `JWT_ACCESS_ISSUER` (`busbondhu`) and
  `JWT_ACCESS_AUDIENCE` (`busbondhu-passenger`).
- Sent as `Authorization: Bearer <token>`.
- Verified for signature, issuer, audience, expiry and token type.
- The middleware reloads the session and passenger, rejects revoked/expired
  sessions, inactive accounts and stale `ver` values.

### Refresh token

- Opaque random token, prefixed `bbr_`, generated with `crypto.randomBytes(32)`.
- Only a SHA-256 hash is stored in `PassengerSession`.
- Lifetime: `REFRESH_TOKEN_EXPIRES_IN`, default `30d`.
- Transport (Phase 6.1): an `HttpOnly` cookie named `bb_refresh` scoped to
  `Path=/api/auth`. The raw refresh token is never returned in JSON.
- Cookie attributes are configured through `AUTH_COOKIE_*` variables; a
  production deployment uses `Secure` and an explicit `SameSite` value.

### Rotation and revocation

`POST /api/auth/refresh` runs in a transaction:

1. Locks the matching session row `FOR UPDATE`.
2. Rejects unknown, expired, revoked or inactive-account sessions.
3. Creates a new session with a new opaque refresh token.
4. Marks the previous session `revokedAt` and `replacedBySessionId`.
5. Returns a new access token and sets the rotated refresh cookie.

Reuse detection: presenting an already revoked refresh token revokes **all**
active sessions for that passenger (the token family) and increments
`tokenVersion`, so outstanding access tokens also stop working. A second
concurrent refresh therefore cannot reuse the same token successfully.

## Authentication endpoints

### Register

`POST /api/auth/register`

```json
{
  "fullName": "Arnab Maiti",
  "email": "passenger@example.com",
  "phone": "+919876543210",
  "password": "StrongPassword123!"
}
```

Returns `201` with the safe passenger profile, access token, `tokenType:
"Bearer"`, and access-token lifetime. The refresh token is delivered only in an
`HttpOnly` `Set-Cookie` header and is not part of the JSON body.

Email is normalized to lowercase; phone spaces, dashes, dots, parentheses and
`+` prefixes are normalized. Duplicate email or phone returns `409`.

### Login

`POST /api/auth/login`

```json
{
  "email": "passenger@example.com",
  "password": "StrongPassword123!"
}
```

Returns `200` with a new access token and sets a new refresh cookie. Invalid
credentials return the generic `401 Invalid email or password`. Inactive
accounts with valid credentials return `403 Account is inactive`.

### Refresh

`POST /api/auth/refresh`

Reads the refresh token from the `bb_refresh` cookie; no request body is
required. Returns a new access token and rotates the cookie. Invalid, expired,
missing or reused cookies return `401`, and the cookie is cleared.

### Logout

`POST /api/auth/logout`

Reads the `bb_refresh` cookie, revokes the matching session if it exists, and
clears the cookie. Repeated logout requests return `200`, and the response never
reveals whether another passenger's session exists.

### Logout all

`POST /api/auth/logout-all`

Requires `Authorization: Bearer <accessToken>`. Revokes every active session for
the authenticated passenger and returns the revoked count. Other passengers are
unaffected.

## Passenger profile endpoints

### Get profile

`GET /api/passengers/me`

Returns ID, full name, email, phone, active flag, verification flags/timestamps,
and creation/update timestamps. Never returns `passwordHash` or session secrets.

### Update profile

`PATCH /api/passengers/me`

Allowed: `fullName`, `phone`. Phone changes are uniqueness-checked.

Rejected with `400`: `id`, `email`, `password`, `passwordHash`, `isActive`,
verification timestamps, role/privilege fields and session fields.

Email is immutable in Phase 6 because no verification workflow exists. A future
phase must add a verified email-change flow rather than allowing an unverified
change.

### Change password

`POST /api/passengers/me/change-password`

```json
{
  "currentPassword": "OldPassword123!",
  "newPassword": "NewStrongPassword456!"
}
```

- Verifies the current password.
- Validates and hashes the new password.
- Revokes every other active session.
- Keeps the current refresh session so the caller is not logged out immediately.
- Increments `tokenVersion`, immediately invalidating every access token issued
  before the change (including the token used for this request).
- Returns `passwordChanged: true`, `currentSessionKept: true`,
  `accessTokensInvalidated: true` and `sessionsRevoked`.

## Password reset

### Request reset

`POST /api/auth/forgot-password`

```json
{ "email": "passenger@example.com" }
```

Always returns a generic `200` so account existence is not disclosed. When the
account exists and is active, an opaque `bbrp_` token is generated; only its
SHA-256 hash is stored. Previous unused reset tokens for that passenger are
invalidated.

### Submit reset

`POST /api/auth/reset-password`

```json
{
  "token": "bbrp_...",
  "newPassword": "NewStrongPassword456!"
}
```

- Validates token hash, expiry and single-use state under a `FOR UPDATE` lock.
- Atomically consumes the token.
- Updates the password hash and increments `tokenVersion`.
- Revokes all passenger sessions.
- Invalidates other outstanding reset tokens.
- Reusing the token returns `400 Invalid or expired reset token`.

### Email delivery status

Phase 6.1 provides a provider abstraction in `src/services/email/`. When
`EMAIL_PROVIDER=none` (the default), the reset request still returns a generic
`200`, but the response explicitly reports that email delivery is not configured
and that no email was sent. No token is logged. With `EMAIL_PROVIDER=resend`,
the adapter sends through the provider's HTTPS API and reports failures honestly.

In `NODE_ENV=test` only, `forgot-password` includes `data.resetToken` so tests
can exercise the flow. This is never returned in development or production. See
[`phase-6.1-auth-hardening.md`](./phase-6.1-auth-hardening.md) for provider setup.

## Booking ownership and authorization

All booking endpoints now require passenger authentication:

| Endpoint                                      | Authorization                          |
| --------------------------------------------- | -------------------------------------- |
| `POST /api/trips/:tripId/bookings`            | Authenticated passenger                |
| `GET /api/bookings/:bookingId`                | Owner only                             |
| `GET /api/bookings/reference/:reference`      | Owner only                             |
| `POST /api/bookings/:bookingId/cancel`        | Owner only                             |
| `POST /api/bookings/:bookingId/confirm`       | Authenticated, then `403` (see below)  |

- `passengerId` on new bookings comes only from the authenticated token.
- Any `passengerId` in a request body is ignored.
- Non-owners receive `404 Booking not found`, matching the missing-booking
  response so booking existence is not leaked.
- Booking lookup by reference is no longer public.
- Seat-locking, expiry and cancellation internals from Phase 5 are unchanged.
- `confirmBooking` remains exported for trusted backend operations, but the
  passenger HTTP endpoint returns:
  `403 Booking confirmation requires payment verification and is not available through the passenger API`
  It does not change booking or seat state.

**Phase 7 must call the trusted confirmation service only after a verified
payment. A passenger request is not proof of payment.**

## Authentication middleware

`src/middleware/passengerAuth.middleware.js` exports `requirePassengerAuth`:

- Reads `Authorization: Bearer <token>`.
- Verifies signature, issuer, audience, expiry and token type.
- Loads the `sid` session and rejects revoked/expired sessions.
- Loads the passenger and rejects missing/inactive accounts and stale
  `tokenVersion` values with `401`.
- Attaches `req.passenger = { id, email }` and `req.authSessionId`.
- Never trusts client-supplied passenger IDs.
- Is completely separate from GPS API-key authentication.

Usage:

```js
import { requirePassengerAuth } from "../middleware/passengerAuth.middleware.js";

router.post("/:tripId/bookings", requirePassengerAuth, createBookingController);
```

## Security protections

- bcrypt password hashing with configurable cost.
- Generic invalid-credential errors and dummy bcrypt comparison for unknown emails.
- Short-lived access tokens bound to a live session and passenger token version.
- Server-side revocable refresh sessions with rotation and reuse detection.
- SHA-256 token hashing at rest for refresh, reset and verification tokens.
- Single-use, expiring password reset and verification tokens with transactional
  consumption.
- Refresh tokens transported in `HttpOnly` cookies and never exposed in JSON.
- Origin/Referer allow-list checks (CSRF defence) on state-changing auth and
  passenger routes; CORS alone is not treated as CSRF protection.
- Ownership checks on booking reads and cancellation.
- Profile-field allow-list and rejection of privilege/status/email changes.
- Rate limiting on registration, login, refresh, password reset, verification
  and authenticated change-password endpoints. Production limits are applied;
  tests use a high limit for the original policies to avoid cross-test
  interference. Change-password uses an atomic per-passenger counter. GPS rate
  limiting is untouched.
- No secrets, passwords, refresh tokens or reset/verification tokens are logged.

## Environment variables

| Variable                           | Default              | Notes                                         |
| ---------------------------------- | -------------------- | --------------------------------------------- |
| `JWT_ACCESS_SECRET`                | test/dev fallback    | Required in production, at least 32 chars     |
| `JWT_ACCESS_EXPIRES_IN`            | `15m`                | Access-token lifetime                         |
| `JWT_ACCESS_ISSUER`                | `busbondhu`          | JWT issuer                                    |
| `JWT_ACCESS_AUDIENCE`              | `busbondhu-passenger`| JWT audience                                  |
| `REFRESH_TOKEN_EXPIRES_IN`         | `30d`                | Refresh-session lifetime                      |
| `PASSWORD_RESET_TOKEN_EXPIRES_IN`  | `30m`                | Reset-token lifetime                          |
| `PASSWORD_HASH_COST`               | `12`                 | bcrypt cost, 10–15                            |
| `VERIFICATION_TOKEN_EXPIRES_IN`    | `24h`                | Email/phone verification lifetime             |
| `AUTH_COOKIE_NAME`                 | `bb_refresh`         | Refresh cookie name                           |
| `AUTH_COOKIE_PATH`                 | `/api/auth`          | Refresh cookie path                           |
| `AUTH_COOKIE_SAME_SITE`            | `lax`                | `lax`, `strict` or `none` (`none` needs HTTPS)|
| `AUTH_COOKIE_SECURE`               | production: `true`   | Must be `true` in production                  |
| `AUTH_COOKIE_DOMAIN`               | unset                | Only for a shared parent domain               |
| `FRONTEND_ORIGINS`                 | `CORS_ORIGIN`        | Comma-separated trusted browser origins       |
| `EMAIL_PROVIDER`                   | `none`               | `none` or `resend`                            |
| `EMAIL_FROM`                       | unset                | Required when `EMAIL_PROVIDER=resend`         |
| `EMAIL_PROVIDER_API_KEY`           | unset                | Required when `EMAIL_PROVIDER=resend`         |
| `EMAIL_RESET_URL`                  | `http://localhost:5173/reset-password` | Reset link base URL       |
| `EMAIL_VERIFICATION_URL`           | `http://localhost:5173/verify` | Verification link base URL        |

Production startup calls `validateAuthConfig()` and `validateEmailConfig()` and
fails fast when required configuration is missing or unsafe.
`.env.example` contains placeholders only; the real `.env` is untouched.

## Known limitations

- Email delivery only works when `EMAIL_PROVIDER` and credentials are
  configured; the default configuration reports that no email was sent.
- SMS delivery is not implemented. Phone verification tokens can be generated and
  consumed, but there is no SMS provider.
- Email changes remain blocked until a verified email-change flow exists.
- No account lockout beyond rate limiting.
- Booking confirmation is intentionally disabled for passengers until Phase 7
  payment verification exists.

## Phase boundary

Phase 6 does **not** implement payment gateways, payment webhooks, ticketing,
notifications, or Phase 7. Booking confirmation through a passenger request is
blocked to enforce that boundary.
