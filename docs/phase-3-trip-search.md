# Phase 3 — Trip Management and Passenger Bus Search

Phase 3 hardens trip scheduling and passenger trip search in the BusBondhu
backend. The phase adds scoped administrative authentication for schedule
writes, strict request validation, concurrency-safe scheduling, database-level
integrity constraints, consistent paginated search totals, and a comprehensive
trip integration test suite. The phase is backend-only; no frontend source files
were changed.

## Summary of changes

- Trip creation, update and cancellation now require the shared administrative
  API key.
- Trip reads and passenger search remain public.
- Strict positive-integer, date, time, pagination and status validation.
- All schedule writes run inside transactions that lock the affected bus and/or
  trip rows.
- Bus reassignment is blocked once seat inventory or bookings exist; route
  reassignment is blocked once bookings exist.
- A PostgreSQL exclusion constraint rejects overlapping non-cancelled trips for
  the same bus, even when writes bypass the application.
- `CHECK` constraints enforce `arrivalTime > departureTime` and midnight-stored
  `journeyDate`.
- Search page rows and total count use a repeatable-read snapshot.
- Malformed JSON, oversized bodies and unknown API paths return JSON errors.
- `x-powered-by` is disabled.

## API endpoints

| Method | Path | Authentication |
| ------ | ---- | -------------- |
| `POST` | `/api/trips` | `X-Admin-Api-Key` header |
| `GET` | `/api/trips` | Public |
| `GET` | `/api/trips/:id` | Public |
| `PATCH` | `/api/trips/:id` | `X-Admin-Api-Key` header |
| `PATCH` | `/api/trips/:id/cancel` | `X-Admin-Api-Key` header |
| `GET` | `/api/search` | Public |

Trip seat inventory and booking routes remain under `/api/trips/:tripId/...`
and keep their existing authentication contracts from Phases 4, 5 and 7.

### Administrative authentication

Schedule writes require:

```
X-Admin-Api-Key: <ADMIN_API_KEY>
```

The key is compared in constant time using SHA-256 digests. A missing or wrong
key returns:

```json
{
  "success": false,
  "message": "Administrative authentication required"
}
```

with status `401`. In production, `ADMIN_API_KEY` must be configured with at
least 32 characters and must not use the built-in test key; startup fails
otherwise. In non-production environments an unset key falls back to the
documented test key.

This is a scoped, shared key because the project does not yet have an
operator/admin identity model. Passenger JWTs must not be reused for
administrative schedule changes.

## Trip creation

`POST /api/trips`

```json
{
  "busId": 12,
  "routeId": 4,
  "journeyDate": "2033-01-10",
  "departureTime": "2033-01-10T06:30:00+05:30",
  "arrivalTime": "2033-01-10T10:00:00+05:30"
}
```

Success (`201`):

```json
{
  "success": true,
  "message": "Trip created successfully",
  "data": {
    "id": 101,
    "busId": 12,
    "routeId": 4,
    "journeyDate": "2033-01-10T00:00:00.000Z",
    "departureTime": "2033-01-10T01:00:00.000Z",
    "arrivalTime": "2033-01-10T04:30:00.000Z",
    "status": "SCHEDULED",
    "bus": { "id": 12, "busNumber": "..." },
    "route": { "id": 4, "name": "...", "code": "..." }
  }
}
```

Rules:

1. `busId` and `routeId` must be positive safe integers. Scientific notation,
   hexadecimal, whitespace and decimal strings are rejected.
2. `journeyDate` must use `YYYY-MM-DD` and be a real calendar date. It is stored
   as UTC midnight.
3. `departureTime` and `arrivalTime` must be ISO-8601 timestamps with an
   explicit timezone (`Z` or `±HH:MM`). A timestamp without a timezone is
   rejected.
4. `arrivalTime` must be strictly later than `departureTime`.
5. `journeyDate` must equal the departure calendar date in `Asia/Kolkata`.
6. The bus and route must exist, the route must be active, and the bus and route
   must belong to the same operator.
7. The bus must not already have a non-cancelled trip whose
   `[departureTime, arrivalTime)` range overlaps the requested range.
8. Back-to-back trips are allowed; the intervals are half-open, so an arrival at
   exactly the next departure time does not conflict.

Error behaviour:

| Status | Example |
| ------ | ------- |
| `400` | Invalid IDs, date/time format, time ordering, Kolkata date mismatch |
| `401` | Missing or wrong administrative key |
| `404` | Bus or route not found |
| `409` | Overlapping trip for the same bus |
| `500` | Unexpected server failure |

Concurrent creations for the same bus serialize on a `Bus` row lock before the
conflict check. The database exclusion constraint is the final safety net.

## Trip listing

`GET /api/trips`

Query parameters:

| Parameter | Rules |
| --------- | ----- |
| `page` | Positive integer, default `1`, maximum `100000` |
| `limit` | Positive integer, default `20`, maximum `100` |
| `journeyDate` | `YYYY-MM-DD`; filters one UTC-midnight day |
| `busId` | Positive integer |
| `routeId` | Positive integer |
| `operatorId` | Positive integer; filters by route operator |
| `status` | One of `SCHEDULED`, `BOARDING`, `DEPARTED`, `COMPLETED`, `CANCELLED`, `DELAYED` |

Response shape:

```json
{
  "success": true,
  "message": "Trips fetched successfully",
  "trips": [],
  "pagination": {
    "page": 1,
    "limit": 20,
    "total": 0,
    "totalPages": 0
  }
}
```

Ordering is stable: `journeyDate ASC`, then `departureTime ASC`, then `id ASC`.
Invalid pagination, filter IDs, dates or statuses return `400`; invalid dates are
no longer converted into `500` responses.

## Trip details

`GET /api/trips/:id`

Returns the trip with its bus, route, route operator and route stops ordered by
`sequence ASC`. A missing trip returns `404`; a non-numeric, zero or
scientific-notation ID returns `400`.

## Trip update

`PATCH /api/trips/:id`

Allowed fields: `busId`, `routeId`, `journeyDate`, `departureTime`,
`arrivalTime`. At least one field is required. Unknown fields are rejected with
`400` instead of being silently ignored.

Validation mirrors trip creation, with these additional rules:

- `DEPARTED`, `COMPLETED` and `CANCELLED` trips cannot be updated.
- The trip row is locked before validation and conflict checking.
- The target bus row is locked before the conflict check.
- The trip excludes itself from the overlap check.
- Changing the bus is blocked with `409` if any `TripSeat` or `Booking` exists
  for the trip.
- Changing the route is blocked with `409` if any `Booking` exists for the trip.
- The target bus and route must satisfy the same operator/active/conflict rules
  as creation.

## Trip cancellation

`PATCH /api/trips/:id/cancel`

- Locks the trip row inside a transaction.
- Returns `404` for a missing trip and `400` for an invalid ID.
- Returns `400` for `DEPARTED` or `COMPLETED` trips.
- Repeated cancellation is idempotent: an already `CANCELLED` trip returns `200`
  with the cancelled record.
- Cancelled trips are excluded from future overlap checks and from the database
  exclusion constraint.

## Passenger search

`GET /api/search`

Query parameters:

| Parameter | Rules |
| --------- | ----- |
| `from` | Exact stop name, case-insensitive, non-empty, maximum 200 characters |
| `to` | Exact stop name, case-insensitive, non-empty, maximum 200 characters |
| `fromStopId` | Positive integer stop ID |
| `toStopId` | Positive integer stop ID |
| `journeyDate` | Required `YYYY-MM-DD` |
| `page` | Positive integer, default `1`, maximum `100000` |
| `limit` | Positive integer, default `20`, maximum `100` |

A name or its corresponding stop ID is required for each side. When both a name
and an ID are supplied for the same side, they must match. Origin and destination
cannot be the same stop.

Search semantics:

- The origin and destination must both exist on the trip's route.
- The destination `RouteStop.sequence` must be greater than the origin sequence.
- Repeated stop names cannot duplicate a trip: one lateral subquery per side
  selects at most one matching route stop.
- Name matching uses `lower(name) = lower($1)`, so `%` and `_` are literal
  characters rather than wildcards. It is an exact match, not a contains search.
- Only `CANCELLED` trips and inactive routes are excluded. `COMPLETED` trips are
  still returned; see Known limitations.
- The bus operator must equal the route operator.
- Ordering is `departureTime ASC`, then `id ASC`.
- Page rows and `COUNT(*)` execute in one repeatable-read transaction so the
  returned page and `pagination.total` come from the same snapshot.

Response fields per trip:

`tripId`, `departureTime`, `arrivalTime`, `status`, `busId`, `busNumber`,
`routeId`, `routeName`, `routeCode`, `operatorId`, `operatorName`, `originId`,
`originName`, `destinationId`, `destinationName`.

## Database integrity

Migration: `prisma/migrations/20261114120000_add_trip_integrity_constraints`.

It adds:

1. `CREATE EXTENSION IF NOT EXISTS btree_gist`.
2. `Trip_bus_time_no_overlap` — an exclusion constraint on
   `busId WITH =` and `tsrange(departureTime, arrivalTime, '[)') WITH &&` for
   rows where `status <> 'CANCELLED'`.
3. `Trip_arrival_after_departure` — `CHECK (arrivalTime > departureTime)`.
4. `Trip_journeyDate_midnight` — `CHECK (journeyDate = date_trunc('day',
   journeyDate))`.
5. `Trip_journeyDate_departureTime_id_idx` for trip-list ordering and date
   ranges.
6. `Trip_busId_departureTime_idx` for same-bus conflict lookups.

The application still performs a friendly conflict check while holding a bus
row lock. The exclusion constraint protects against direct SQL, fixtures or
future services that bypass the service layer. Violations are mapped to `409`
(overlap) or `400` (invalid schedule).

## Security measures

- Scoped administrative key on trip creation, update and cancellation.
- Constant-time key comparison using fixed-length SHA-256 digests.
- Production key length and test-key reuse checks at startup.
- Strict request validation: positive integers, safe integers, maximum page and
  limit, allowed status values and allowed update fields.
- Explicit timezone requirement for schedule timestamps.
- All schedule writes in transactions with row locks.
- Reassignment guards protect seat inventory and booking history.
- Parameterized raw SQL for passenger search; no string interpolation of user
  input.
- Repeatable-read search snapshot for consistent totals.
- JSON 404 and error handlers; malformed JSON returns `400`, oversized bodies
  return `413`, and the JSON body limit is `100kb`.
- `x-powered-by` disabled.
- Unknown update fields are rejected instead of silently ignored.

## Environment variables

| Variable | Purpose |
| -------- | ------- |
| `ADMIN_API_KEY` | Shared key for administrative trip write endpoints. Required and at least 32 characters in production. |

`.env.example` contains a placeholder only. `.env` remains git-ignored and must
never be committed.

## Testing

Focused suites:

```
npx vitest run tests/trip.test.js
npx vitest run tests/search.test.js
```

Full suite:

```
npm test
```

`tests/trip.test.js` covers:

- successful creation with UTC-normalized timestamps;
- administrative key enforcement on create, update and cancel;
- missing bus/route, inactive route and operator mismatch;
- invalid dates, timestamps without timezones, reversed times and Kolkata date
  mismatch;
- strict ID parsing and invalid pagination/filter values;
- overlapping trips, back-to-back boundaries and concurrent same-bus creation;
- list filters, stable ordering, pagination boundaries and accurate totals;
- details with ordered stops;
- safe updates, self-exclusion from conflict checks and update blocking for
  departed/completed/cancelled trips;
- reassignment guards for seat inventory and bookings;
- concurrent updates targeting the same bus;
- idempotent cancellation and cancellation blocking for departed/completed
  trips.

`tests/search.test.js` covers name matching, case-insensitivity, repeated stop
names, sequence ordering, stop IDs, cancelled/inactive exclusion, pagination,
stable ordering, wildcard literals and request validation.

Trip tests use dedicated dates `2033-01-10` through `2033-01-20` and dedicated
fixture buses. They run only against `TEST_DATABASE_URL`
(`busbondhu_db_test`) and clean up their trips, seats and bookings afterwards.
The development database `busbondhu_db` is not used by the automated suite.

The test runner seeds fixtures and applies migrations to the test database only.
If the full suite is run on a small local PostgreSQL instance, connection
contention can occur; see Known limitations.

## Postman request matrix

Replace `{{baseUrl}}`, `{{adminKey}}`, `{{busId}}`, `{{routeId}}`,
`{{tripId}}`, `{{fromStopId}}` and `{{toStopId}}` with environment values.

| # | Method | URL / body | Expected |
| - | ------ | ---------- | -------- |
| 1 | `POST` | `/api/trips` with `X-Admin-Api-Key: {{adminKey}}` and a valid body | `201` |
| 2 | `POST` | Same as #1 without the key | `401` |
| 3 | `POST` | Same as #1 with a wrong key | `401` |
| 4 | `POST` | Valid body but `busId: "1e2"` | `400` |
| 5 | `POST` | Valid body but missing timezone in `departureTime` | `400` |
| 6 | `POST` | Valid body with `arrivalTime` before `departureTime` | `400` |
| 7 | `POST` | Valid body with a `journeyDate` that differs from the Kolkata departure date | `400` |
| 8 | `POST` | Valid body, then repeat with an overlapping time for the same bus | `201`, then `409` |
| 9 | `POST` | Back-to-back trip starting exactly at the previous `arrivalTime` | `201` |
| 10 | `GET` | `/api/trips?page=1&limit=20` | `200` with `trips` and `pagination` |
| 11 | `GET` | `/api/trips?busId={{busId}}&journeyDate=2033-01-10` | `200` |
| 12 | `GET` | `/api/trips?status=UNKNOWN` | `400` |
| 13 | `GET` | `/api/trips?journeyDate=2033-02-30` | `400` |
| 14 | `GET` | `/api/trips?page=0` or `limit=101` | `400` |
| 15 | `GET` | `/api/trips/{{tripId}}` | `200` with ordered `route.stops` |
| 16 | `GET` | `/api/trips/not-a-number` | `400` |
| 17 | `GET` | `/api/trips/999999` | `404` |
| 18 | `PATCH` | `/api/trips/{{tripId}}` with the admin key and new times | `200` |
| 19 | `PATCH` | Same without the admin key | `401` |
| 20 | `PATCH` | `{ "status": "BOARDING" }` | `400` (unknown field) |
| 21 | `PATCH` | Empty body `{}` | `400` |
| 22 | `PATCH` | New times that overlap another trip of the same bus | `409` |
| 23 | `PATCH` | Cancel a departed/completed trip | `400` |
| 24 | `PATCH` | `/api/trips/{{tripId}}/cancel` with the admin key | `200` with `status: CANCELLED` |
| 25 | `PATCH` | Repeat #24 | `200` (idempotent) |
| 26 | `PATCH` | `/api/trips/{{tripId}}/cancel` without the key | `401` |
| 27 | `GET` | `/api/search?from={{fromName}}&to={{toName}}&journeyDate=2033-01-10` | `200` |
| 28 | `GET` | `/api/search?fromStopId={{fromStopId}}&toStopId={{toStopId}}&journeyDate=2033-01-10` | `200` |
| 29 | `GET` | Search with the origin and destination reversed | `200` with no matching trips |
| 30 | `GET` | Search with `from=%` and `to=_` | `200`, treated as literal names |
| 31 | `GET` | Search without `journeyDate` | `400` |
| 32 | `GET` | Search with the same origin and destination stop | `400` |
| 33 | `GET` | Search with `page=100001` or `limit=101` | `400` |
| 34 | `POST` | `/api/trips` with malformed JSON | `400` with a JSON error |
| 35 | `GET` | an unknown `/api/...` path | `404` with a JSON error |

## Known limitations

- Administrative authentication is a shared key; there is no per-operator
  identity or role model yet. Phase 4 now applies the same key to seat
  mutations and records seat-status audits. Admin routes for routes, stops,
  buses and operators remain unauthenticated and should be covered by a broader
  admin/operator identity phase.
- Only cancellation changes trip status through the public API. There is no
  endpoint to mark a trip `BOARDING`, `DEPARTED` or `COMPLETED`; those
  transitions remain future work.
- Cancelling a trip does not cancel its bookings or payments and does not issue
  refunds. Phase 5/7 side effects must be handled in a future integration.
- Search excludes only `CANCELLED` trips. `COMPLETED` trips may still appear for
  a journey date; whether to hide them depends on the product spec.
- Name search is exact and case-insensitive, not fuzzy or prefix-based. Users
  must type the full stop name unless they use `fromStopId`/`toStopId`.
- The trip list uses offset pagination. Very deep pages remain bounded by the
  maximum page value but are still less efficient than cursor pagination.
- The exclusion constraint depends on the `btree_gist` extension. The migration
  requires permission to create extensions; review this on managed PostgreSQL
  providers.
- The automated suite runs against a single local test database with
  `maxWorkers: 2` so parallel test files do not exhaust a small PostgreSQL
  `max_connections` (100 by default). Increase workers only with a larger
  connection budget.
- No load or soak testing has been performed. Query plans should be checked
  against production-sized data before launch.

## Applying the migration

The migration was applied to the test database only. Before deploying to
development or production:

1. Back up the target database.
2. Run the read-only pre-checks for overlapping non-cancelled trips, non-midnight
   `journeyDate` values and invalid time ranges.
3. Apply migrations through the normal deployment pipeline.
4. Verify that `btree_gist` is installed and the three constraints/indexes exist.
5. Re-run the trip and search suites against a test copy of production data.

## Phase boundary

Phase 3 completes trip scheduling validation, concurrency protection, listing,
details, safe updates and cancellation, passenger search consistency, database
integrity constraints and comprehensive integration tests. Phase 4 has not been
started.
