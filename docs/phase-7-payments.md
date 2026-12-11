# Phase 7 — Razorpay Payments and Booking Confirmation

Phase 7 adds a secure, idempotent Razorpay payment lifecycle to the BusBondhu
backend. Bookings are confirmed only after a server-verified captured payment,
and seats move from `LOCKED` to `BOOKED` exactly once. The phase is backend-only;
no frontend source files were changed.

## Summary of changes

- Razorpay order creation for pending, unexpired, owner-owned bookings.
- Checkout signature verification followed by a server-to-server payment fetch.
- Raw-body webhook endpoint with its own HMAC secret and durable event inbox.
- Booking confirmation through the existing `confirmBooking()` service, never
  through an unrestricted passenger endpoint.
- Payment status API with ownership enforcement and safe fields only.
- Full-refund orchestration for confirmed-booking cancellations, with a
  `Refund` state machine and verified `refund.processed` / `refund.failed`
  webhooks. Success is never assumed without provider confirmation.
- Focused tests with a fully mocked Razorpay SDK. No real payment request is
  made by the automated suite.

## API endpoints

| Method | Path | Authentication |
| ------ | ---- | -------------- |
| `POST` | `/api/bookings/:bookingId/payments` | Passenger bearer token |
| `POST` | `/api/bookings/:bookingId/payments/verify` | Passenger bearer token |
| `GET`  | `/api/bookings/:bookingId/payments` | Passenger bearer token |
| `POST` | `/api/payments/webhook` | Razorpay webhook signature only |

The webhook route is mounted before `express.json()` and uses
`express.raw({ type: "application/json", limit: "256kb" })`, because the
signature covers the exact raw request bytes.

### Create a payment order

`POST /api/bookings/:bookingId/payments`

Required header: `Idempotency-Key` (1–128 characters).

The request body is ignored. Amount and currency are always derived from the
stored booking (`Booking.totalAmount`, `Booking.currency`) and converted from
INR to integer paise with rounding checks. A client-supplied amount or currency
cannot influence the gateway order.

Success (`200`):

```json
{
  "success": true,
  "message": "Payment order created successfully.",
  "data": {
    "paymentId": 1,
    "bookingId": 42,
    "orderId": "order_...",
    "amount": 100000,
    "currency": "INR",
    "status": "PENDING",
    "keyId": "rzp_test_..."
  }
}
```

Checks performed under a `SELECT ... FOR UPDATE` lock on the booking:

1. Booking exists and belongs to the authenticated passenger.
2. Booking status is `PENDING`.
3. `expiresAt` is in the future.
4. Every active booking seat still points at a `LOCKED` trip seat on the same
   trip.
5. The booking amount and currency are valid.
6. The idempotency key is not already used by another booking.
7. No other active payment attempt exists for the booking.

Retry behaviour:

- Repeating the same key returns the same stored attempt and gateway order.
- A `FAILED` or `CANCELLED` attempt with the same key is reset and reused, so a
  gateway failure can be retried without creating duplicate payment rows.
- An active attempt that already has a gateway order is returned instead of
  creating a second order.
- An active attempt without a gateway order (for example, another request still
  in flight) returns `409`.
- Gateway failures return `502`, mark the attempt `FAILED`, and never expose the
  provider error or credentials.

`keyId` is the public Razorpay key identifier. The key secret and webhook secret
are never returned, logged or persisted in payment metadata.

### Verify checkout payment

`POST /api/bookings/:bookingId/payments/verify`

```json
{
  "razorpay_order_id": "order_...",
  "razorpay_payment_id": "pay_...",
  "razorpay_signature": "..."
}
```

Verification steps:

1. Authenticate the passenger and enforce booking ownership.
2. Require a `PENDING` or `CONFIRMED` booking.
3. Find the stored attempt by booking **and** stored gateway order ID.
4. Reject a different `gatewayPaymentId` already attached to the attempt.
5. Reject a gateway payment ID already attached to another attempt.
6. Recompute `HMAC-SHA256(orderId + "|" + paymentId, RAZORPAY_KEY_SECRET)` and
   compare it in constant time.
7. Fetch the payment from Razorpay server-to-server.
8. Require the gateway payment ID, order ID, amount (paise), currency and
   `captured` status to match the stored attempt.
9. Confirm the booking, then mark the payment `CAPTURED`.

A successful browser callback is never treated as proof of payment; step 7 is
mandatory. Duplicate verification of an already-captured, already-confirmed
booking returns `200` with `idempotent: true` and does not confirm twice.

### Payment status

`GET /api/bookings/:bookingId/payments`

Returns attempts for the booking, newest first. Ownership is enforced; another
passenger receives `404`. Returned fields:

`id`, `bookingId`, `provider`, `status`, `amount`, `amountPaise`, `currency`,
`gatewayOrderId`, `gatewayPaymentId`, `paymentMethod`, `failureCode`,
`failureDescription`, `authorizedAt`, `capturedAt`, `failedAt`, `refunds[]`,
`createdAt`, `updatedAt`.

Each `refunds[]` entry exposes `id`, `paymentId`, `provider`, `status`,
`amount`, `amountPaise`, `currency`, `reason`, `gatewayRefundId`,
`failureCode`, `failureDescription`, `requestedAt`, `processedAt`, `failedAt`,
`createdAt` and `updatedAt`. The internal idempotency key and raw gateway
metadata are not returned.

### Webhook

`POST /api/payments/webhook`

Required headers:

- `X-Razorpay-Signature` — `HMAC-SHA256(rawBody, RAZORPAY_WEBHOOK_SECRET)`
- `X-Razorpay-Event-Id` — Razorpay event identifier, used for deduplication

No passenger JWT is required or accepted on this route. The endpoint is
authenticated solely by the webhook signature, which is compared in constant
time before the payload is parsed or persisted.

Processing:

| Event | Behaviour |
| ----- | --------- |
| `payment.captured` | Finds the attempt by order ID, checks amount/currency, confirms the booking and captures the payment. |
| `payment.failed` | Marks the attempt `FAILED` with the provider failure code/description. Never confirms the booking. |
| `refund.processed` | Marks the matching `Refund` `PROCESSED` when amount/currency match; otherwise `FAILED` with `WEBHOOK_AMOUNT_MISMATCH`. |
| `refund.failed` | Marks the matching `Refund` `FAILED` with the provider error code/description. |
| Anything else | Persisted as `IGNORED`; no business action. |

Deduplication and retries:

- `WebhookEvent.eventId` is unique, so the same delivery cannot be processed
  twice. A repeat returns `200` with `duplicate: true`.
- Verified payloads are stored before processing. A repeated event ID while the
  first delivery is still `PROCESSING` is treated as a duplicate.
- A previously `FAILED` event may be retried by Razorpay and is reprocessed.
- Signature, event-ID and payload-shape failures return `400` before any event is
  stored.
- Business failures (for example an amount mismatch or an expired booking) are
  stored as `FAILED` and acknowledged with `200`, so Razorpay does not retry a
  permanently unprocessable event forever.
- Unexpected internal failures return `500` after marking the event `FAILED`.

## Payment lifecycle

```
Booking PENDING (seats LOCKED)
        |
        | POST /payments (Idempotency-Key)
        v
Payment CREATED --gateway order--> PENDING
        |                              |
        | gateway failure              | verify / payment.captured
        v                              v
Payment FAILED                confirmBooking() -> seats BOOKED
                                       |
                                       v
                              Payment CAPTURED
```

Payment confirmation order is deliberate:

1. The gateway payment is verified as captured.
2. The existing `confirmBooking()` service confirms the booking and books seats.
3. Only then is the payment marked `CAPTURED`.

If confirmation fails, the payment is **not** marked successful. The attempt is
annotated with `failureCode: "RECONCILIATION_REQUIRED"` and a reason, and the
API returns a safe `409`. This covers:

- booking expired between capture and confirmation (seats are released and the
  booking becomes `EXPIRED`),
- seats no longer locked by the booking,
- booking cancelled or removed concurrently.

If the booking is already `CONFIRMED`, a captured payment is recorded without a
second confirmation. If the payment is already `CAPTURED`, replaying checkout
verification or a captured webhook is idempotent.

### Known orphan cases

- If the process crashes after Razorpay creates an order but before its ID is
  persisted, the attempt stays `CREATED` without a gateway order and further
  requests receive `409`. Operator reconciliation is required; the code does not
  guess whether the request is still in flight.
- If the process crashes after `confirmBooking()` succeeds but before the payment
  row is marked `CAPTURED`, a later verification or captured webhook completes
  the capture without confirming twice.

### Refund lifecycle (Phase 5 cancellation integration)

Cancellation of a `CONFIRMED` booking creates a full-refund intent inside the
cancellation transaction; the Razorpay API call happens only **after commit**:

```text
Refund REQUESTED --provider call--> PROCESSING --refund.processed--> PROCESSED
                                      |               or direct API "processed"
                                      +--refund.failed--> FAILED
      provider/network error --------> FAILED (REFUND_REQUEST_FAILED)
```

- At most one `Refund` row per captured `Payment` (unique `paymentId`).
- Full amount only; no partial refunds in this phase.
- A failed provider call does not roll back the cancellation or seat release;
  it records a reconciliation-required `FAILED` refund.
- Repeated cancellation returns the existing refund and never calls Razorpay
  twice.
- `PROCESSED` is reported only after Razorpay confirms via the API response or
  a signature-verified webhook with matching amount/currency.
- Refund webhooks use the same raw-body signature verification and event
  deduplication as payment webhooks.

## Security measures

- Passenger authentication and ownership checks on every booking payment route.
- Server-derived amount and currency; client values are ignored.
- INR-to-paise conversion with safe-integer and positivity checks.
- `Idempotency-Key` required and unique per payment record.
- Booking-row and payment-row locks serialize concurrent attempts.
- HMAC SHA-256 checkout signatures using `RAZORPAY_KEY_SECRET`.
- HMAC SHA-256 webhook signatures using `RAZORPAY_WEBHOOK_SECRET` (separate
  secret).
- Constant-time signature comparison with length checks.
- Server-to-server Razorpay payment fetch; browser callbacks are not trusted.
- Amount, currency, order ID, payment ID and captured status all revalidated.
- Duplicate checkout replay and duplicate webhook delivery are safe and
  idempotent.
- `WebhookEvent.eventId` uniqueness prevents duplicate processing.
- Webhook payloads are only parsed after successful signature verification.
- Error responses are generic; provider errors, secrets and full payloads are
  never logged or returned.
- The passenger confirmation endpoint remains `403`; only verified payment flows
  can confirm bookings.
- The key secret and webhook secret are never logged, stored in payment metadata
  or returned by any endpoint.

## Database

Phase 7's own schema changes were limited to migration
`20261107184848_add_razorpay_payments` (`Payment`, `WebhookEvent`, enums).
Phase 5 later added migration `20261114150000_add_booking_audit_and_refunds`,
which introduces `Refund` and `BookingStatusAudit` and adds
`Payment.refunds`. No existing Phase 7 column was removed or rewritten.

- `Payment.idempotencyKey`, `gatewayOrderId` and `gatewayPaymentId` are unique.
- `WebhookEvent.eventId` is unique.
- `Refund.paymentId` and `Refund.gatewayRefundId` are unique;
  `Refund.payment` uses `ON DELETE RESTRICT`.
- Existing booking, seat and authentication tables keep their Phase 5 shape.

Test execution applies migrations only to `TEST_DATABASE_URL`
(`busbondhu_db_test`). The development database `busbondhu_db` is not migrated,
reset or cleaned by this phase.

## Environment variables

| Variable | Purpose |
| -------- | ------- |
| `RAZORPAY_KEY_ID` | Public Razorpay key ID returned to clients as `keyId`. |
| `RAZORPAY_KEY_SECRET` | Checkout signature verification and gateway SDK authentication. |
| `RAZORPAY_WEBHOOK_SECRET` | Webhook signature verification only. |

`.env.example` contains placeholders only. `.env` is not overwritten and remains
git-ignored. If the provider is not configured, payment endpoints return a safe
`503` rather than attempting a request.

## Testing

Focused suite:

```
npx vitest run --root . tests/payments.test.js
```

`tests/payments.test.js` mocks `src/config/razorpay.js` in the test worker and
starts a test-owned HTTP server so the mocked SDK is the one the app uses. No
real Razorpay request is made.

Coverage includes:

- order success, missing idempotency key, invalid/missing/foreign bookings,
  expiry, non-pending status, unlocked seats, invalid amount, repeated key,
  key reuse across bookings, concurrent active attempt blocking, gateway
  failure and retry;
- valid/invalid checkout signatures, wrong order, wrong amount/currency, wrong
  booking, uncaptured payment, gateway fetch failure, duplicate verification,
  already-confirmed reconciliation and the restricted passenger confirm route;
- valid/invalid webhook signatures, missing event ID/signature, malformed and
  invalid payloads, duplicate delivery, repeated capture with a new event ID,
  captured/failed/unsupported events and amount mismatch;
- booking consistency: seats booked once, failed payments do not confirm,
  expired bookings are not confirmed after capture and are flagged for
  reconciliation;
- payment status: safe fields, newest-first ordering, authentication, ownership
  and invalid booking IDs;
- refunds: successful provider-processed refund, provider failure recorded as
  `FAILED` with idempotent cancellation, `PROCESSING` promoted by verified
  `refund.processed`, `refund.failed`, amount mismatch and unknown/malformed
  refund webhooks, and refunds exposed through the payment status API.

Fixture data uses bus `940112`, trip `940440`, date `2032-01-10` and addresses
`@busbondhu.test` under the dedicated test database. Fixtures are deleted
after the suite.

## Known limitations

- No automated payment or refund reconciliation worker. Inconsistent states are
  recorded with `failureCode: "RECONCILIATION_REQUIRED"`, `REFUND_REQUEST_FAILED`
  or event status `FAILED` and require operator action.
- A refund returned as `pending` by Razorpay stays `PROCESSING` until a verified
  `refund.processed` / `refund.failed` webhook arrives. If that webhook is lost,
  manual reconciliation is required.
- Partial refunds and refunds for non-captured payments are not supported.
- A crash between gateway order creation and persistence leaves an active
  attempt without an order ID; it is intentionally blocked with `409` rather
  than risking a duplicate order.
- A crash while a webhook event is `PROCESSING` leaves it marked as a duplicate
  on redelivery. Operators must reset the event to `RECEIVED`/`FAILED` to retry.
- No partial payments, SMS/email payment notifications or ticketing are
  implemented. Full-refund handling for confirmed cancellations is described in
  the refund lifecycle section above.
- Webhook processing is synchronous within the request; high-volume deployments
  should move it to a queue while keeping the same signature and uniqueness
  guarantees.

## Production deployment requirements

1. Set `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` and
   `RAZORPAY_WEBHOOK_SECRET` in the production environment. Never commit them.
2. Register `POST /api/payments/webhook` in the Razorpay dashboard and subscribe
   to `payment.captured`, `payment.failed`, `refund.processed` and
   `refund.failed`.
3. Terminate TLS before the app and do not let a proxy transform or re-serialize
   the webhook body; the raw bytes must reach `express.raw`.
4. Keep Razorpay and the API clocks reasonably synchronized; booking expiry is
   compared to server time.
5. Monitor `Payment` rows with `failureCode = 'RECONCILIATION_REQUIRED'`,
   `Refund` rows with `status = 'FAILED'` or stale `PROCESSING`,
   `WebhookEvent.status = 'FAILED'` and stale `PROCESSING` events. Build an
   operator runbook for manual reconciliation with Razorpay.
6. Apply migrations through the normal deployment pipeline, including Phase 5's
   `20261114150000_add_booking_audit_and_refunds` for refund support.
7. Review rate limits and reverse-proxy body limits; the webhook route accepts up
   to `256kb`.

## Phase boundary

Phase 7 completes payment order creation, checkout verification, webhook
processing, booking confirmation consistency and payment status reporting.
Full-refund orchestration for Phase 5 cancellations is integrated through this
same provider/webhook layer; no separate payment system was introduced.
Phase 8 has not been started.
