# Phase 5 — Passenger Booking, Seat Reservation and Confirmation

Phase 5 is complete for the BusBondhu backend. It adds passenger-owned booking
creation, atomic temporary seat locking, race-safe expiration, trusted
confirmation through the Phase 7 payment workflow, cancellation with Razorpay
refund orchestration, booking history, audit records and real-time seat events.

Backend only. No frontend file was changed. Notifications, SMS/push, ticket PDF,
QR delivery and notification scheduling belong to Phase 8 and are **not**
implemented here.

## Audit baseline

Before implementation the existing code was inspected: Phase 3 trip/search,
Phase 4 seat layout/inventory/availability, Phase 6 passenger auth, Phase 7
Razorpay order/verify/webhook flow, Prisma schema and migrations, transaction
helpers, Socket.IO setup, test safety helpers and existing suites.

Key findings that shaped the design:

| Area | Existing state before Phase 5 | Action taken |
| ---- | ----------------------------- | ------------ |
| Booking models | Present from the earlier migration | Extended with status audit and refund records |
| `TripSeat.status` | Already the Phase 4 seat state | Kept as the **single authoritative availability source** |
| `BookingSeat.isActive` | Assignment link | Kept as "this booking still owns this seat" |
| Confirmation | `confirmBooking()` trusted service existed; passenger route returned `403` | Kept the `403` boundary; Phase 7 calls the service after verified capture |
| Expiration | Service-level cleanup existed | Added lazy execution on writes and reads; no scheduler/Redis added |
| Refunds | No refund model or provider call | Added `Refund`, guarded state machine and verified refund webhooks |
| Real-time | Phase 4 trip seat rooms and `seatAvailabilityUpdated` | Reused the same room/event after transaction commit |
| History | Passenger history existed | Added `journeyDate` filter and a more specific composite index |
| Admin read | No booking audit trail | Added admin-key-protected detail with `statusAudits` |

## Authoritative state model

There is no duplicated "booking availability" table. Availability is derived
from one source:

- `TripSeat.status ∈ {AVAILABLE, LOCKED, BOOKED, BLOCKED}` is authoritative.
- `BookingSeat.isActive = true` means that booking currently owns the seat.
- `Booking.status` is the reservation lifecycle; `Payment.status` and
  `Refund.status` are provider lifecycle states. They are separate.
- Historical `BookingSeat` rows keep `isActive = false` after release.

```text
TripSeat:
  AVAILABLE --create booking--> LOCKED --verified payment--> BOOKED
      ^                            |                          |
      |                            |                          |
      +------ expiry / cancel ------+---------- cancel ---------+

Booking:
  (none) --create--> PENDING --verified payment--> CONFIRMED
                       |                              |
                       +-- expiry / cancel --> EXPIRED / CANCELLED
                       (CONFIRMED -cancel-> CANCELLED)
```

Allowed booking transitions:

```text
PENDING   -> CONFIRMED
PENDING   -> EXPIRED
PENDING   -> CANCELLED
CONFIRMED -> CANCELLED   (inside the configured cancellation window)
```

No client request can set status, seat price, expiry time or seat status.

## Schema design

New in migration `20261114150000_add_booking_audit_and_refunds`
(applied to the isolated test database only):

### `BookingStatusAudit`

Append-only lifecycle audit. `Booking.status` remains the current state; the
audit table records who/what caused each transition.

| Field | Type | Notes |
| ----- | ---- | ----- |
| `id` | `Int` | Primary key |
| `bookingId` | `Int` | FK to `Booking`, `ON DELETE CASCADE` |
| `previousStatus` | `BookingStatus?` | `null` for creation |
| `newStatus` | `BookingStatus` | Resulting state |
| `actor` | `String` | `passenger:<id>`, `system:payment`, `system:expiration` |
| `reason` | `String?` | Short human-readable reason |
| `createdAt` | `DateTime` | Automatic |

Index: `[bookingId, createdAt]`.

### `Refund`

| Field | Type | Notes |
| ----- | ---- | ----- |
| `id` | `Int` | Primary key |
| `paymentId` | `Int` | Unique FK to `Payment`, `ON DELETE RESTRICT` |
| `provider` | `PaymentProvider` | Currently `RAZORPAY` |
| `status` | `RefundStatus` | `REQUESTED`, `PROCESSING`, `PROCESSED`, `FAILED` |
| `amount` | `Decimal(12,2)` | Full captured amount; no partial refunds |
| `currency` | `String` | From the captured payment |
| `reason` | `String?` | Cancellation reason |
| `gatewayRefundId` | `String?` | Unique Razorpay refund ID |
| `failureCode`, `failureDescription` | `String?` | Reconciliation information |
| `requestedAt`, `processedAt`, `failedAt` | `DateTime?` | Lifecycle timestamps |

Index: `[status, createdAt]`. At most one `Refund` row per captured `Payment`,
enforced by the unique `paymentId`.

### Existing booking tables

- `Booking.bookingReference` is unique and generated server-side with
  `randomBytes`.
- `Booking` has `@@index([tripId, status])`, `@@index([status, expiresAt])` and
  `@@index([passengerId, status, createdAt, id])` (replaces a redundant
  single-column passenger index).
- `BookingSeat.@@unique([bookingId, tripSeatId])` blocks duplicate seats in one
  booking, and a partial unique index
  `WHERE "isActive" = true ON (tripSeatId)` blocks double allocation at the
  database level.
- `Booking.trip` and `BookingSeat.tripSeat` use `ON DELETE RESTRICT`; trips and
  their seat inventory cannot be deleted while history exists.

## Locking and concurrency

Creation/lifecycle transactions use a consistent lock order:

1. `Trip` row with `SELECT ... FOR UPDATE` — serializes the trip.
2. Expired pending bookings for that trip are reclaimed in the same transaction.
3. `TripSeat` rows locked in ascending id order.
4. Physical `BusSeat` rows locked in ascending id order before checking
   `isActive`.
5. Seat status updates are conditional (`AVAILABLE -> LOCKED`,
   `LOCKED -> AVAILABLE`, `LOCKED -> BOOKED`, `BOOKED -> AVAILABLE`) and the
   affected row count is verified.
6. `Booking` rows are locked before confirm/cancel/expire changes.
7. Audit rows and seat events are prepared inside the transaction; Socket.IO
   events are emitted **only after commit**.
8. Serialization/deadlock errors (`P2034`, `40001`, `40P01`) are retried on safe
   paths; exhausted retries surface as `409`.

Multi-seat creation is atomic: if any seat is unavailable, inactive, missing or
already locked, the entire transaction rolls back and no partial reservation
remains. Seat selection is limited to 1–10 unique IDs.

## Expiration

Expiry is server-controlled via `BOOKING_LOCK_DURATION_MINUTES` (default 5).
Clients cannot supply `expiresAt`.

`expirePendingBookings({ now, limit, passengerId, tripId })` is invoked lazily:

- before creating a booking for the same trip,
- before detail/reference reads of a stale booking,
- before passenger history reads,
- before Phase 4 trip-seat list, availability-summary and detail reads,
- inside cancellation/confirmation when a lock has elapsed.

It re-locks the trip and booking, re-checks `PENDING` and `expiresAt <= now`,
releases only that booking's still-`LOCKED` active seats, writes an
`EXPIRED` audit row and returns a seat-event list. It is idempotent; repeated
calls skip already-expired rows. No background scheduler or Redis dependency was
introduced. There is no public expiration endpoint.

Race safety: confirmation checks expiry *after* acquiring the trip and booking
locks. A booking that expires while confirmation is running ends `EXPIRED`,
never `CONFIRMED`; both the expiry and confirmation paths serialize on the same
row locks.

## Confirmation boundary

The passenger endpoint `POST /api/bookings/:id/confirm` still returns `403`.
That behavior was verified and preserved. Confirmation happens only through the
trusted `confirmBooking()` service, called by Phase 7 after:

1. checkout signature verification,
2. server-to-server Razorpay fetch,
3. amount/currency/order/payment/captured-status validation.

`confirmBooking()` also accepts trusted `actor` and `reason` values so payment
confirmation is audited as `system:payment`. Replayed verification and duplicate
webhook deliveries do not confirm twice. Expired, cancelled or already-confirmed
bookings are rejected with `409`.

## Cancellation and refund state machine

`POST /api/bookings/:id/cancel` is owner-only (other passengers receive `404`).

```text
Booking CANCELLED transaction (atomic):
  release active seats -> AVAILABLE
  BookingSeat.isActive = false
  Booking.status = CANCELLED, cancelledAt = now
  create Refund intent when a CAPTURED payment exists
  write CANCELLED audit row
  COMMIT
          |
          +-- after commit: request Razorpay refund (outside DB transaction)
                    |
                    +-- processed  -> Refund PROCESSED
                    +-- pending    -> Refund PROCESSING, wait for webhook
                    +-- provider error -> Refund FAILED (REFUND_REQUEST_FAILED)
```

Full refund only, at most one per captured payment. A cancellation succeeds and
releases seats even when Razorpay is unavailable; the failure is durably
recorded for reconciliation. `PROCESSED` is reported only when the provider API
or a **signature-verified** `refund.processed` webhook confirms it.

Verified webhooks:

| Event | Result |
| ----- | ------ |
| `refund.processed` | `PROCESSED` when amount/currency match; `FAILED` with `WEBHOOK_AMOUNT_MISMATCH` otherwise |
| `refund.failed` | `FAILED` with provider error code/description |
| `refund.created` / other | Ignored |

Repeated cancellation returns the existing refund and never calls Razorpay
again. The cancellation response includes top-level `refund`;
`GET /api/bookings/:id/payments` includes each payment's `refunds`.

## Audit trail

Every transition writes `BookingStatusAudit` with actor and reason. Admin read
`GET /api/bookings/admin/:bookingId` requires `x-admin-api-key` and returns the
chronological audit array. Passenger detail endpoints do not expose it.

## Real-time events

Phase 4's `trip:<tripId>:seats` room and `seatAvailabilityUpdated` event are
reused. Service-layer booking transitions publish through
`src/sockets/seatEvents.js`, wired once in `src/server.js`. Payload contains only
`tripId`, `seatId`, `seatNumber`, `status`, `bookable` and `updatedAt` — no
passenger or booking data. Failed transactions emit nothing. Multi-instance
broadcast requires a Redis adapter, which is not configured in this phase.

## API endpoints

| Method | Path | Auth | Purpose |
| ------ | ---- | ---- | ------- |
| `POST` | `/api/trips/:tripId/bookings` | Passenger JWT | Create lock |
| `POST` | `/api/bookings` | Passenger JWT | Canonical alias, body `tripId` + `seatIds` |
| `GET` | `/api/passengers/me/bookings` | Passenger JWT | History, `page`, `limit`, `status`, `journeyDate` |
| `GET` | `/api/bookings/:id` | Owner JWT | Detail; lazy expiry |
| `GET` | `/api/bookings/reference/:reference` | Owner JWT | Detail by reference |
| `GET` | `/api/bookings/admin/:id` | `x-admin-api-key` | Detail + audit trail |
| `POST` | `/api/bookings/:id/confirm` | Passenger JWT | Always `403`; use payment verify |
| `POST` | `/api/bookings/:id/cancel` | Passenger JWT | Cancel + refund orchestration |
| `GET` | `/api/trips/:tripId/seats` | Public | Availability; lazy expiry |

### Postman verification matrix

Assume `{{baseUrl}}` is the API origin, `{{token}}` is a passenger bearer token,
`{{adminKey}}` is the shared admin key, and fixture IDs are from the test DB.

| # | Method | URL | Headers | Body | Expected status | Expected response |
| - | ------ | --- | ------- | ---- | --------------- | ----------------- |
| 1 | `POST` | `/api/trips/940410/bookings` | `Authorization: Bearer {{token}}`, `Content-Type: application/json` | `{"seatIds":[5001,5002]}` | `201` | `success:true`, `data.status:"PENDING"`, `data.bookingReference`, `data.expiresAt`, `data.seats[].status:"LOCKED"` |
| 2 | `POST` | `/api/bookings` | same | `{"tripId":940410,"seatIds":[5001]}` | `201` | Same shape as #1 |
| 3 | `POST` | `/api/bookings` | same | `{"seatIds":[5001]}` | `400` | `message:"Invalid trip ID"` |
| 4 | `POST` | `/api/trips/940410/bookings` | same | `{"seatIds":[5001,5001]}` | `400` | `message:"Duplicate seat IDs are not allowed"` |
| 5 | `POST` | `/api/trips/940410/bookings` | same | 11 unique seat IDs | `400` | `message:"A booking can contain at most 10 seats"` |
| 6 | `POST` | `/api/trips/940410/bookings` | same | Already locked seat ID | `409` | `message` contains `is not available` |
| 7 | `GET` | `/api/passengers/me/bookings?page=1&limit=2&status=PENDING&journeyDate=2030-01-15` | `Authorization: Bearer {{token}}` | — | `200` | `data.bookings[]`, `data.pagination{page,limit,total,totalPages}` |
| 8 | `GET` | `/api/passengers/me/bookings?journeyDate=2030-13-45` | same | — | `400` | `message:"journeyDate must be a valid YYYY-MM-DD date"` |
| 9 | `GET` | `/api/bookings/{{bookingId}}` | owner token | — | `200` | `data.status`, `data.trip`, `data.seats[]` |
| 10 | `GET` | `/api/bookings/{{bookingId}}` | other passenger token | — | `404` | `message:"Booking not found"` |
| 11 | `GET` | `/api/bookings/reference/{{reference}}` | owner token | — | `200` | Same booking as #9 |
| 12 | `GET` | `/api/bookings/admin/{{bookingId}}` | `x-admin-api-key: {{adminKey}}` | — | `200` | `data.statusAudits[]` in chronological order |
| 13 | `GET` | `/api/bookings/admin/{{bookingId}}` | no admin key | — | `401` | `message:"Administrative authentication required"` |
| 14 | `POST` | `/api/bookings/{{bookingId}}/confirm` | owner token | — | `403` | Confirmation requires payment verification |
| 15 | `POST` | `/api/bookings/{{bookingId}}/cancel` | owner token | — | `200` | `data.status:"CANCELLED"`, `data.refund` (`null` or refund object) |
| 16 | `POST` | `/api/bookings/{{bookingId}}/cancel` | other passenger token | — | `404` | `message:"Booking not found"` |
| 17 | `GET` | `/api/trips/940410/seats` | none | — | `200` | Seat statuses reflect lazy expiry |
| 18 | `GET` | `/api/bookings/{{expiredBookingId}}` | owner token | — | `200` | `data.status:"EXPIRED"`, seats inactive/available |

Payment/refund Postman requests are documented in
[Phase 7 — Payments](phase-7-payments.md).

## Configuration

| Variable | Default | Meaning |
| -------- | ------- | ------- |
| `BOOKING_LOCK_DURATION_MINUTES` | `5` | Lock lifetime, 1–60 |
| `BOOKING_CANCELLATION_CUTOFF_MINUTES` | `120` | Confirmed cancellation cutoff before departure |
| `BOOKING_SEAT_PRICE_INR` | `500.00` | Trusted flat per-seat price |
| `BOOKING_CURRENCY` | `INR` | Booking/payment currency |
| `ADMIN_API_KEY` | test-only fallback outside production | Shared admin key (>=32 chars in production) |

Phase 4 has no per-seat or per-trip price; the flat server-side price is the
smallest trusted source. `BookingSeat.seatPrice` snapshots it and
`Booking.totalAmount` is the exact `Decimal` sum.

## Error responses

```json
{ "success": false, "message": "..." }
```

| Status | Cases |
| ------ | ----- |
| `400` | Invalid/missing trip, booking or seat ID; empty/duplicate seats; bad filters; >10 seats |
| `401` | Missing passenger/admin credentials |
| `403` | Passenger confirmation endpoint |
| `404` | Missing or non-owned booking/seat; seat from another trip |
| `409` | Unavailable/inactive seat, expired/cancelled/already confirmed booking, closed cancellation window, concurrent conflict |
| `502` | Razorpay refund request failure is recorded as `FAILED`, not surfaced as a fake success |
| `500` | Unexpected failure or invalid configuration |

## Tests

```bash
npx vitest run tests/booking.test.js
npx vitest run tests/payments.test.js
npm run lint
npm test
```

`tests/booking.test.js` covers creation, validation, atomic multi-seat locking,
two-passenger and overlapping-seat concurrency, 10-seat boundary, alias, lazy
read expiry, history filters/pagination, IDOR, admin audit read, `DELAYED`
bookability, expiry-vs-confirm race, concurrent confirmation and the Socket.IO
publisher. `tests/payments.test.js` covers payment verification plus the refund
lifecycle and refund webhooks. Razorpay is mocked only at its SDK boundary; the
database constraints and transactions are real and run against
`TEST_DATABASE_URL` (`busbondhu_db_test`). Development/production databases are
never cleaned.

## Performance and reliability review

- Indexes used: `[tripId, status]`, `[status, expiresAt]`,
  `[passengerId, status, createdAt, id]`, `[tripId, status]` on `TripSeat`,
  `[tripSeatId, isActive]`, `[bookingId, createdAt]` on audits,
  `[status, createdAt]` on refunds and `[provider, status, createdAt]` on payments.
- The trip row lock bounds write serialization to one trip, not the whole table.
- Lazy expiry is bounded by `limit` (default 100, max 1000; read paths use 200)
  and scoped to a passenger/trip where possible.
- Seat event payloads are built with a single `findMany` per changed seat set —
  no per-seat query loop.
- Webhook `eventId` uniqueness prevents duplicate provider work.
- No load/throughput number is claimed; no load test was run against shared or
  production infrastructure.

## Known limitations

- No background expiration worker. Stale locks are reclaimed lazily on relevant
  reads/writes; a dashboard that never performs those operations will not clean
  up rows proactively.
- Trip cancellation (`PATCH /api/trips/:id/cancel`) only changes `Trip.status`;
  it does not release or refund existing bookings. Cross-phase operator workflow
  is still required.
- Phase 7's stale `WebhookEvent.status = PROCESSING` case still needs operator
  reset before redelivery can be reprocessed.
- Multi-instance Socket.IO broadcasts need a Redis adapter, which is not
  configured.
- Refund reconciliation for `FAILED` refunds is manual; no automated Razorpay
  reconciliation job exists.
- Flat seat pricing only; dynamic/per-seat pricing is out of scope.
- Passenger confirmation remains intentionally disabled (`403`); the trusted
  service boundary is the only confirmation path.
- Notifications, tickets, QR codes and scheduling are Phase 8 and are not part
  of this phase.
