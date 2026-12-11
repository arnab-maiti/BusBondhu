# Phase 6 — Step 2: Access-token format compatibility

This document records the Step 2 decision for access tokens: what the current
format requires, what happens to older tokens, and how clients migrate. It is
backend-only and does not change any Phase 1–5 API contract for currently valid
tokens.

## Established format (inspection result)

`src/utils/passengerTokens.js` is the single place where access tokens are
signed and verified.

| Claim | Signer (`signAccessToken`) | Verifier (`verifyAccessToken`) |
| ----- | -------------------------- | ------------------------------ |
| `sub` | Always set from `passengerId` | Required, positive safe integer |
| `sid` | Always set from `sessionId` | Required, positive safe integer |
| `ver` | Always set from `tokenVersion` | Required, non-negative safe integer |
| `type` | Always `"access"` | Required, must equal `"access"` |

The verifier also enforces the `HS256` algorithm plus the configured issuer,
audience and expiry through `jsonwebtoken.verify`.

**Finding:** `sid` and `ver` are already mandatory in the existing token format.
They are not newly introduced requirements. A token without them was not a
valid alternative format under the current code — it was never accepted by
`verifyAccessToken`.

## Decision: reject legacy tokens, no bypass

Tokens issued before session binding (no `sid`/`ver`) remain rejected. This
preserves existing behavior rather than changing it.

No compatibility bypass was added:

- There is no code path that accepts a token with a missing `sid` or `ver`.
- There is no fallback that derives a session or token version from `sub`.
- There is no config flag that relaxes the required claim set.

Reason: accepting a legacy token would remove the per-session and
`tokenVersion` revocation guarantees. Logout, logout-all, password change and
password reset would no longer reliably invalidate those tokens.

Internally the missing-claim case is reported as `LegacyAccessTokenFormatError`
so it can be identified in tests. This error class is not exposed through the
API and its message is the same generic claim message used before this step.

## Compatibility impact

Clients holding an access token minted before the session-binding change will
receive `401` on protected endpoints such as `GET /api/passengers/me`. This is
the pre-existing behavior of the current format and is unchanged by Step 2.

Clients that send refresh tokens in a JSON body are also affected by the
earlier move to `HttpOnly` cookies: `POST /api/auth/refresh` reads only the
`bb_refresh` cookie. That transport change is from Phase 6.1 and is not altered
here.

## Client migration path

1. On a `401` from a protected endpoint, call `POST /api/auth/refresh` with
   credentials enabled so the `bb_refresh` cookie is sent.
2. If refresh succeeds, retry the original request once with the new access
   token. The new token carries `sid` and `ver`.
3. If refresh returns `401` (no valid cookie, expired or revoked session),
   discard local auth state and send the user through a fresh login or
   registration. A successful login/register issues a new cookie and a new
   session-bound access token.
4. Do not attempt to repair a legacy token client-side. There is no supported
   way to add `sid`/`ver` to an existing token.

## Error behavior

All access-token failures produce the same response, so no token detail leaks
to callers:

```json
{ "success": false, "message": "Invalid or expired access token" }
```

A token whose session row is missing/revoked/expired, or whose passenger is
inactive or whose `ver` no longer matches, is rejected by the middleware with
the equally generic message `"Invalid or inactive account"`. Both responses
include `WWW-Authenticate: Bearer`. Missing, malformed, expired, wrong-type,
wrong-signature, legacy-format and inactive-session cases reveal no token
details to the caller.

## Tests

`tests/token-compatibility.test.js` covers:

- Current tokens: mandatory claims present, direct verification, end-to-end
  acceptance, and `signAccessToken` output.
- Legacy tokens: missing `sid`, missing `ver`, missing both, API rejection,
  generic error text, and confirmation that a signed but unknown session still
  fails the live-session check.
- Malformed tokens, expired tokens, wrong-secret signatures, wrong type, wrong
  issuer and wrong audience.

## Remaining risks

- Any client that never adopted cookie-based refresh must re-login once. There
  is no silent upgrade path for that transport change.
- A compromised `JWT_ACCESS_SECRET` would still allow forged tokens; secret
  rotation and production validation are handled by `authConfig.js` and are
  outside this step.
- The per-request session lookup remains necessary for immediate revocation.
  Removing it would weaken the guarantees described above.

## Phase boundary

Step 2 changes no route, no request/response shape for valid tokens, and no
authorization boundary. Option A for Step 8 (minimal admin-key rollout with a
temporary grace mode) remains approved but is **not** implemented in this step.
