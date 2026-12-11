# Phase 4 — Seat Layout and Seat Availability

Phase 4 adds physical bus seat layouts and trip-specific seat inventory to the
BusBondhu backend. It is backend-only and does not include booking, payment, or
seat-locking workflows; those remain owned by Phase 5 and later phases.

Phase 4 was completed in two passes. The first pass added the base layout and
inventory tables. The hardening pass added immutable layout versions, protected
administrative writes, an audit trail, a database integrity trigger, a
lightweight availability endpoint and real-time availability events.

## Database models

### `Bus` — active layout pointer

| Field                     | Type  | Notes                                        |
| ------------------------- | ----- | -------------------------------------------- |
| `activeSeatLayoutVersion` | `Int` | Default `1`; the version new trips snapshot  |

Every physical seat belongs to exactly one layout version of a bus. Creating a
new layout version updates this pointer atomically.

### `BusSeat` — physical seat layout

| Field           | Type       | Notes                                   |
| --------------- | ---------- | --------------------------------------- |
| `id`            | `Int`      | Primary key                             |
| `busId`         | `Int`      | Foreign key to `Bus`                    |
| `layoutVersion` | `Int`      | Default `1`; immutable layout identity  |
| `seatNumber`    | `String`   | Display label, unique per version       |
| `rowNumber`     | `Int`      | Positive integer                        |
| `columnNumber`  | `Int`      | Positive integer                        |
| `deck`          | `Int`      | `1` or `2`, default `1`                 |
| `seatType`      | `SeatType` | Default `SEATER`                        |
| `isActive`      | `Boolean`  | Default `true`                          |
| `createdAt`     | `DateTime` | Automatically managed                   |
| `updatedAt`     | `DateTime` | Automatically managed                   |

Constraints:

- `@@unique([busId, layoutVersion, seatNumber])` — a seat number is unique inside
  one layout version, so a later version can reuse it.
- `@@unique([busId, layoutVersion, deck, rowNumber, columnNumber])` — two seats
  cannot share a position inside one version.
- Indexes: `[busId, layoutVersion, isActive]`, `[busId, layoutVersion, seatType]`.
- Deleting a bus cascades its seats; a seat referenced by trip inventory cannot
  be deleted (`Restrict`).

Layout integrity rules enforced by the service:

- Seat metadata (`seatNumber`, `rowNumber`, `columnNumber`, `deck`, `seatType`)
  is immutable once the seat is referenced by any `TripSeat`.
- Only `isActive` may change on a referenced seat. Deactivation is always safe
  because it only affects future inventory and makes existing inventory
  non-bookable.
- Layout changes that must alter seat metadata use a **new layout version**, so
  historical trip inventory keeps its original seat identity.

### `TripSeat` — trip inventory

| Field       | Type         | Notes                                       |
| ----------- | ------------ | ------------------------------------------- |
| `id`        | `Int`        | Primary key; used as `:seatId` in trip APIs |
| `tripId`    | `Int`        | Foreign key to `Trip`                       |
| `busSeatId` | `Int`        | Foreign key to `BusSeat`                    |
| `status`    | `SeatStatus` | Default `AVAILABLE`                         |
| `createdAt` | `DateTime`   | Automatically managed                       |
| `updatedAt` | `DateTime`   | Automatically managed                       |

Constraints:

- `@@unique([tripId, busSeatId])` — one inventory row per seat per trip.
- Indexes: `[tripId, status]`, `[busSeatId]`.
- `TripSeat.trip` cascades when a trip is deleted.
- `TripSeat.busSeat` restricts deletion while inventory references the seat.
- The `TripSeat_bus_match_trigger` database trigger rejects inventory whose
  `busSeatId` does not belong to the trip's assigned `busId`. Application checks
  remain in place for clear API errors; the trigger is the final integrity guard.

### `SeatStatusAudit` — administrative audit trail

| Field            | Type         | Notes                               |
| ---------------- | ------------ | ----------------------------------- |
| `id`             | `Int`        | Primary key                         |
| `tripSeatId`     | `Int`        | Foreign key to `TripSeat`           |
| `previousStatus` | `SeatStatus` | Status before the manual change     |
| `newStatus`      | `SeatStatus` | Status after the manual change      |
| `actor`          | `String`     | Default `ADMIN_API_KEY`             |
| `createdAt`      | `DateTime`   | Automatically managed               |

Index: `[tripSeatId, createdAt]`. Rows cascade when the inventory row is deleted.
The audit row is written inside the same transaction as the status update, so a
failed update never leaves an orphan audit entry.

### Seat types

`SEATER`, `SLEEPER`, `SEMI_SLEEPER`, `LADIES`, `ACCESSIBLE`.

### Seat statuses

`AVAILABLE`, `LOCKED`, `BOOKED`, `BLOCKED`.

Phase 4's administrative endpoint may only set `AVAILABLE` or `BLOCKED`.
`LOCKED` and `BOOKED` belong to Phase 5 booking and temporary-locking flows.

### Manageable trip statuses

Trip inventory may be initialized or manually adjusted only while the trip is
`SCHEDULED`, `BOARDING` or `DELAYED`. `CANCELLED`, `DEPARTED` and `COMPLETED`
trips are read-only for Phase 4; cancelled trips return `409`.

## Authorization

Seat reads are public. Every seat mutation is administrative and requires the
same shared key used by Phase 3 trip writes:

```
x-admin-api-key: <ADMIN_API_KEY>
```

- Missing or incorrect key: `401`.
- Passenger bearer tokens are not accepted for administrative seat writes.
- `ADMIN_API_KEY` is validated at startup in production. The comparison is
  constant-time.
- Operator ownership is **not** enforced yet because the project has no
  operator identity model. This is documented in Known limitations.

## API endpoints

All endpoints return JSON. Success responses use `{ "success": true, ... }`.
Error responses use `{ "success": false, "message": "...", ... }`.

### Create physical seats in the active layout version

`POST /api/buses/:busId/seats` — admin key required.

Body may be `{ "seats": [...] }` or a bare array.

```json
{
  "seats": [
    {
      "seatNumber": "A1",
      "rowNumber": 1,
      "columnNumber": 1,
      "deck": 1,
      "seatType": "SEATER"
    },
    {
      "seatNumber": "A2",
      "rowNumber": 1,
      "columnNumber": 2,
      "deck": 1,
      "seatType": "LADIES"
    }
  ]
}
```

`201 Created`:

```json
{
  "success": true,
  "message": "Seats created successfully",
  "data": {
    "busId": 12,
    "layoutVersion": 1,
    "totalSeats": 2,
    "seats": [
      {
        "id": 101,
        "busId": 12,
        "layoutVersion": 1,
        "seatNumber": "A1",
        "rowNumber": 1,
        "columnNumber": 1,
        "deck": 1,
        "seatType": "SEATER",
        "isActive": true,
        "createdAt": "2026-11-07T09:00:00.000Z",
        "updatedAt": "2026-11-07T09:00:00.000Z"
      }
    ]
  }
}
```

Rules:

- The bus must exist.
- A maximum of 500 seats may be created per request.
- Seat numbers are trimmed, non-empty, and at most 20 characters.
- `rowNumber` and `columnNumber` must be positive integers.
- `deck` must be `1` or `2`.
- Duplicate seat numbers or positions within the payload return `400`.
- Duplicate seat numbers or positions in the same layout version return `409`.
- Bulk creation runs in a single transaction with the bus row locked.
- Adding seats to the active version affects only future inventory; trips that
  are already initialized keep their snapshot.

### Create a new layout version

`POST /api/buses/:busId/seat-layout/versions` — admin key required.

Body has the same shape as seat creation. The service computes the next version
number, creates the full seat set for that version, and switches
`Bus.activeSeatLayoutVersion` atomically.

`201 Created`:

```json
{
  "success": true,
  "message": "Seat layout version created successfully",
  "data": {
    "busId": 12,
    "layoutVersion": 2,
    "activeLayoutVersion": 2,
    "totalSeats": 40,
    "seats": []
  }
}
```

Existing trips keep pointing at the seats of the version they were initialized
with. New trips initialize from the new active version.

### Get bus seat layout

`GET /api/buses/:busId/seats`

Optional query: `layoutVersion` (positive integer). Omitted means the active
version.

`200 OK`:

```json
{
  "success": true,
  "data": {
    "bus": { "id": 12, "busNumber": "WB-1234" },
    "layoutVersion": 1,
    "activeLayoutVersion": 2,
    "isActiveLayout": false,
    "totalSeats": 40,
    "activeSeats": 38,
    "seats": []
  }
}
```

Seats are ordered by deck, row, column, then seat number. A requested version
with no seats returns `404`.

### Get one physical seat

`GET /api/buses/:busId/seats/:seatId`

`200 OK` returns the seat plus a `bus` summary. If the seat exists but belongs
to another bus, the endpoint returns `404 Seat not found for this bus`.

### Update physical seat metadata

`PATCH /api/buses/:busId/seats/:seatId` — admin key required.

Accepted fields: `seatNumber`, `rowNumber`, `columnNumber`, `deck`,
`seatType`.

```json
{
  "seatNumber": "A5",
  "seatType": "SLEEPER"
}
```

`isActive` must be changed through the dedicated status endpoint. Sending
`isActive` here returns `400`.

If the seat is referenced by trip inventory, any metadata change returns `409`:

```json
{
  "success": false,
  "message": "Seat is referenced by trip inventory and cannot be modified. Create a new layout version instead."
}
```

### Activate or deactivate a physical seat

`PATCH /api/buses/:busId/seats/:seatId/status` — admin key required.

```json
{ "isActive": false }
```

`200 OK` returns the updated physical seat.

Deactivation only affects future trip-inventory initialization and the
`bookable` flag of existing inventory. Existing inventory rows are intentionally
preserved.

### Initialize trip seat inventory

`POST /api/trips/:tripId/seats/initialize` — admin key required.

`201 Created`:

```json
{
  "success": true,
  "message": "Trip seat inventory initialized successfully",
  "data": {
    "trip": {
      "id": 900,
      "busId": 12,
      "routeId": 4,
      "journeyDate": "2026-12-20T00:00:00.000Z",
      "departureTime": "2026-12-20T03:00:00.000Z",
      "arrivalTime": "2026-12-20T07:00:00.000Z",
      "status": "SCHEDULED",
      "bus": { "id": 12, "busNumber": "WB-1234" }
    },
    "layoutVersion": 2,
    "summary": {
      "totalSeats": 38,
      "availableSeats": 38,
      "lockedSeats": 0,
      "bookedSeats": 0,
      "blockedSeats": 0,
      "bookableSeats": 38,
      "inactiveSeats": 0,
      "unavailableSeats": 0,
      "availabilityPercentage": 100
    }
  }
}
```

Rules:

- The trip must exist and be `SCHEDULED`, `BOARDING` or `DELAYED`.
- The trip's assigned bus is read from the trip itself.
- Seats are taken from the bus's **active layout version**.
- Only physical seats with `isActive: true` are copied.
- Every new inventory row starts as `AVAILABLE`.
- A trip with existing inventory returns `409` with code
  `INVENTORY_ALREADY_INITIALIZED` and is not overwritten.
- A bus with no active seats returns `400` with code `NO_ACTIVE_SEATS`.
- Initialization runs in one transaction and locks the trip row to serialize
  concurrent requests; the unique constraint is the final race guard.

### Get trip seat availability

`GET /api/trips/:tripId/seats`

Optional query filters:

- `seatType` — one of the seat types.
- `status` — one of the seat statuses.
- `deck` — `1` or `2`.

Example: `GET /api/trips/900/seats?seatType=SEATER&status=AVAILABLE&deck=1`

`200 OK`:

```json
{
  "success": true,
  "message": "Trip seats fetched successfully",
  "data": {
    "trip": {
      "id": 900,
      "busId": 12,
      "routeId": 4,
      "journeyDate": "2026-12-20T00:00:00.000Z",
      "departureTime": "2026-12-20T03:00:00.000Z",
      "arrivalTime": "2026-12-20T07:00:00.000Z",
      "status": "SCHEDULED",
      "bus": { "id": 12, "busNumber": "WB-1234" }
    },
    "initialized": true,
    "inventoryState": "INITIALIZED",
    "filters": { "seatType": "SEATER", "status": "AVAILABLE", "deck": 1 },
    "summary": {
      "totalSeats": 38,
      "availableSeats": 34,
      "lockedSeats": 0,
      "bookedSeats": 3,
      "blockedSeats": 1,
      "bookableSeats": 32,
      "inactiveSeats": 2,
      "unavailableSeats": 6,
      "availabilityPercentage": 84.21
    },
    "totalReturned": 20,
    "seats": [
      {
        "id": 5001,
        "tripId": 900,
        "status": "AVAILABLE",
        "seatId": 101,
        "seatNumber": "A1",
        "seatType": "SEATER",
        "deck": 1,
        "rowNumber": 1,
        "columnNumber": 1,
        "isActive": true,
        "layoutVersion": 2,
        "bookable": true
      }
    ]
  }
}
```

`summary` always describes the whole trip inventory. Filters only affect the
returned `seats` array and `totalReturned`, so clients can display accurate
counts alongside a filtered list.

`inventoryState` is `INITIALIZED` or `INVENTORY_NOT_INITIALIZED`. A trip with no
inventory returns `200` with empty seats rather than `404`, so clients can show an
initialization prompt.

`bookable` means the physical seat is active **and** the inventory status is
`AVAILABLE`. `bookableSeats` counts those seats across the whole trip.

### Get lightweight availability summary

`GET /api/trips/:tripId/seats/availability`

`200 OK`:

```json
{
  "success": true,
  "message": "Trip seat availability fetched successfully",
  "data": {
    "tripId": 900,
    "tripStatus": "SCHEDULED",
    "initialized": true,
    "inventoryState": "INITIALIZED",
    "summary": {
      "totalSeats": 38,
      "availableSeats": 34,
      "lockedSeats": 0,
      "bookedSeats": 3,
      "blockedSeats": 1,
      "bookableSeats": 32,
      "inactiveSeats": 2,
      "unavailableSeats": 6,
      "availabilityPercentage": 84.21
    }
  }
}
```

This endpoint avoids loading every seat row for list cards and polling clients.

### Get one trip seat

`GET /api/trips/:tripId/seats/:seatId`

`:seatId` is the `TripSeat.id`. The response also exposes `seatId`, which is
the underlying `BusSeat.id`.

`200 OK`:

```json
{
  "success": true,
  "data": {
    "id": 5001,
    "tripId": 900,
    "status": "AVAILABLE",
    "seatId": 101,
    "seatNumber": "A1",
    "seatType": "SEATER",
    "deck": 1,
    "rowNumber": 1,
    "columnNumber": 1,
    "isActive": true,
    "layoutVersion": 2,
    "bookable": true,
    "seat": {
      "id": 101,
      "seatNumber": "A1",
      "rowNumber": 1,
      "columnNumber": 1,
      "deck": 1,
      "seatType": "SEATER",
      "isActive": true,
      "layoutVersion": 2
    },
    "trip": {
      "id": 900,
      "busId": 12,
      "routeId": 4,
      "journeyDate": "2026-12-20T00:00:00.000Z",
      "departureTime": "2026-12-20T03:00:00.000Z",
      "arrivalTime": "2026-12-20T07:00:00.000Z",
      "status": "SCHEDULED",
      "bus": { "id": 12, "busNumber": "WB-1234" }
    },
    "createdAt": "2026-11-07T09:00:00.000Z",
    "updatedAt": "2026-11-07T09:00:00.000Z"
  }
}
```

A seat that belongs to another trip returns `404 Seat not found for this trip`.
A missing trip returns `404 Trip not found`. A cancelled trip returns `409`.

### Administratively change a trip seat status

`PATCH /api/trips/:tripId/seats/:seatId/status` — admin key required.

```json
{ "status": "BLOCKED" }
```

Only `AVAILABLE` and `BLOCKED` are accepted. The endpoint returns:

- `400` for an unknown status or an attempted `LOCKED`/`BOOKED` transition.
- `409` when the current status is `BOOKED` or `LOCKED`; those states are owned
  by Phase 5.
- `409` when the trip is not manageable or is cancelled.
- `409` when an inactive physical seat would be marked `AVAILABLE`.

Every successful change writes a `SeatStatusAudit` row in the same transaction.
No-op changes do not write audit rows.

`200 OK`:

```json
{
  "success": true,
  "message": "Trip seat status updated successfully",
  "data": {
    "id": 5001,
    "tripId": 900,
    "status": "BLOCKED",
    "seatId": 101,
    "seatNumber": "A1",
    "seatType": "SEATER",
    "deck": 1,
    "rowNumber": 1,
    "columnNumber": 1,
    "isActive": true,
    "layoutVersion": 2,
    "bookable": false
  }
}
```

## Real-time availability events

Seat events are broadcast through the existing Socket.IO server. They are
emitted only **after** the database transaction commits.

Client subscription:

```js
socket.emit("subscribeToTripSeats", tripId, (ack) => {});
socket.emit("unsubscribeFromTripSeats", tripId, (ack) => {});
```

Server events:

| Event                       | Payload                                                            |
| --------------------------- | ------------------------------------------------------------------ |
| `seatAvailabilityUpdated`   | `tripId`, `seatId`, `seatNumber`, `status`, `bookable`, `updatedAt` |
| `seatInventoryInitialized`  | `tripId`, `layoutVersion`, `totalSeats`, `initializedAt`            |

Room name: `trip:{tripId}:seats`. Payloads intentionally contain no passenger,
booking, payment or contact data because the room is publicly subscribable.
Polling remains supported; Socket.IO is an optimization, not a requirement.

## Initialization workflow

1. Create the physical layout with `POST /api/buses/:busId/seats`, or create a
   replacement layout with `POST /api/buses/:busId/seat-layout/versions`.
2. Create a trip with the existing Phase 3 trip endpoints.
3. Call `POST /api/trips/:tripId/seats/initialize` once for that trip.
4. Read availability with `GET /api/trips/:tripId/seats/availability` or
   `GET /api/trips/:tripId/seats` and its filters.
5. Use the administrative status endpoint only for `AVAILABLE <-> BLOCKED`
   operational adjustments.
6. When the physical layout must change, create a new layout version instead of
   mutating seats that existing trips reference.

## Validation and error responses

Common status codes:

| Code | Meaning                                                                 |
| ---- | ----------------------------------------------------------------------- |
| 400  | Invalid ID, body, query filter, seat type, status, coordinates or state |
| 401  | Missing or invalid administrative key                                   |
| 404  | Bus, trip, layout version or seat not found (or wrong parent)           |
| 409  | Duplicate seat, protected seat, existing inventory or cancelled trip    |
| 500  | Unexpected server error; details are logged server-side only            |

Machine-readable codes returned with selected `409` errors:

| Code                            | Meaning                                            |
| ------------------------------- | -------------------------------------------------- |
| `TRIP_CANCELLED`                | Trip is cancelled and seat data is read-only       |
| `TRIP_NOT_ELIGIBLE`             | Trip status does not allow inventory management    |
| `INVENTORY_ALREADY_INITIALIZED` | Seat inventory exists for this trip                |
| `NO_ACTIVE_SEATS`               | The active layout version has no active seats      |

Prisma uniqueness violations are translated into `409` responses. Services
verify that requested seats belong to the requested bus or trip before any
mutation. Database constraints and the `TripSeat` trigger back up the
application checks.

## Security considerations

- Every seat mutation requires `x-admin-api-key`; reads are public.
- The comparison is constant-time and production configuration is validated at
  startup.
- A shared key does not provide per-operator identity. `SeatStatusAudit.actor`
  therefore records the mechanism (`admin-api-key`) rather than a person.
- No booking or payment mutations are implemented in Phase 4.
- Tests use `TEST_DATABASE_URL`; the database safety layer rejects databases
  that do not contain a test segment and refuses to run against the development
  database identity.
- Error responses do not include database credentials or raw connection
  details.
- Socket.IO seat payloads contain only availability data.

## Known limitations

- There is no per-operator authentication, RBAC or ownership check. Any holder
  of the shared admin key can modify any bus or trip. This must be replaced by a
  proper operator identity in a later phase.
- There is no seat deletion endpoint. Retire seats by creating a new layout
  version; historical inventory keeps referencing its original version.
- Existing trip inventory is a snapshot: reactivating a physical seat does not
  backfill trips that were initialized while it was inactive.
- There is no bulk inventory resynchronization or reinitialization endpoint.
- `LOCKED` and `BOOKED` transitions are deliberately reserved for Phase 5.
- Cancelling a trip does not automatically change its seat inventory; the
  availability APIs simply refuse to serve cancelled trips.
- The layout version pointer is per bus, not per schedule. All future trips of a
  bus use the same active version until a new one is created.
- Socket.IO events are best-effort. Clients must still tolerate missed events and
  refetch availability.

## Tests

```bash
# Focused Phase 4 tests
npx vitest run --root . tests/seats.test.js

# Full regression suite
npm test

# Lint
npm run lint
```

`tests/seats.test.js` covers administrative authorization, layout creation,
duplicate and invalid seat handling, metadata immutability, activation changes,
active-version inventory initialization, duplicate and concurrent
initialization, filters, lightweight availability, cancelled-trip rejection,
inactive-seat bookability, audit rows, database constraints and trigger
enforcement, layout version isolation and Socket.IO payload shape.

## Postman request matrix

Replace `{{baseUrl}}`, `{{adminKey}}`, `{{busId}}`, `{{tripId}}`,
`{{seatId}}` and `{{busSeatId}}` with environment values. Every mutation needs
the header `x-admin-api-key: {{adminKey}}`.

| #  | Method  | URL / body                                                         | Expected |
| -- | ------- | ------------------------------------------------------------------ | -------- |
| 1  | `POST`  | `/api/buses/{{busId}}/seats` without the admin key                  | `401` |
| 2  | `POST`  | Same with a wrong admin key                                         | `401` |
| 3  | `POST`  | Same with a valid key and a valid `seats` array                     | `201` |
| 4  | `POST`  | Repeat #3 with the same seat numbers                                | `409` |
| 5  | `POST`  | A new seat number at an existing position                           | `409` |
| 6  | `POST`  | Two identical seat numbers inside the payload                       | `400` |
| 7  | `POST`  | `seatType: "INVALID"`                                               | `400` |
| 8  | `POST`  | `rowNumber: 0`                                                      | `400` |
| 9  | `POST`  | `deck: 3`                                                           | `400` |
| 10 | `POST`  | `/api/buses/999999/seats` with a valid key                          | `404` |
| 11 | `POST`  | `/api/buses/not-a-number/seats`                                     | `400` |
| 12 | `GET`   | `/api/buses/{{busId}}/seats`                                        | `200` with active version |
| 13 | `GET`   | `/api/buses/{{busId}}/seats?layoutVersion=1`                        | `200` |
| 14 | `GET`   | `/api/buses/{{busId}}/seats?layoutVersion=99`                       | `404` |
| 15 | `GET`   | `/api/buses/{{busId}}/seats?layoutVersion=abc`                      | `400` |
| 16 | `GET`   | `/api/buses/{{busId}}/seats/{{busSeatId}}`                          | `200` |
| 17 | `GET`   | A seat ID under a different bus                                     | `404` |
| 18 | `PATCH` | `/api/buses/{{busId}}/seats/{{busSeatId}}` with a new `seatType`    | `200` |
| 19 | `PATCH` | Same with `isActive` in the metadata body                           | `400` |
| 20 | `PATCH` | Same seat number as another seat in the version                     | `409` |
| 21 | `PATCH` | A referenced seat's `seatNumber` or `seatType`                      | `409` |
| 22 | `PATCH` | `/api/buses/{{busId}}/seats/{{busSeatId}}/status` `{ "isActive": false }` | `200` |
| 23 | `PATCH` | Same with `{ "isActive": "yes" }`                                   | `400` |
| 24 | `PATCH` | Same without the admin key                                          | `401` |
| 25 | `POST`  | `/api/buses/{{busId}}/seat-layout/versions` with a valid seat set   | `201` |
| 26 | `GET`   | `/api/buses/{{busId}}/seats` after #25                              | `200`, new active version |
| 27 | `GET`   | `/api/buses/{{busId}}/seats?layoutVersion=<old>`                    | `200`, old seats unchanged |
| 28 | `POST`  | `/api/buses/{{busId}}/seat-layout/versions` with `{ "seats": [] }`  | `400` |
| 29 | `POST`  | `/api/trips/{{tripId}}/seats/initialize` without the admin key      | `401` |
| 30 | `POST`  | Same with the admin key on a bus with no active seats               | `400` + `NO_ACTIVE_SEATS` |
| 31 | `POST`  | Same on a valid scheduled trip                                      | `201` |
| 32 | `POST`  | Repeat #31                                                          | `409` + `INVENTORY_ALREADY_INITIALIZED` |
| 33 | `POST`  | Two concurrent #31 calls on a fresh trip                            | one `201` and one `409` |
| 34 | `POST`  | Initialize a `CANCELLED` trip                                       | `409` + `TRIP_CANCELLED` |
| 35 | `GET`   | `/api/trips/{{tripId}}/seats`                                       | `200` with `summary` and seats |
| 36 | `GET`   | `/api/trips/{{tripId}}/seats?seatType=LADIES&deck=1`                | `200` filtered |
| 37 | `GET`   | `/api/trips/{{tripId}}/seats?status=INVALID`                        | `400` |
| 38 | `GET`   | `/api/trips/{{tripId}}/seats?deck=3`                                | `400` |
| 39 | `GET`   | `/api/trips/{{tripId}}/seats/availability`                          | `200` summary only |
| 40 | `GET`   | `/api/trips/999999/seats/availability`                              | `404` |
| 41 | `GET`   | `/api/trips/{{tripId}}/seats/{{seatId}}`                            | `200` |
| 42 | `GET`   | A trip seat ID under a different trip                               | `404` |
| 43 | `PATCH` | `/api/trips/{{tripId}}/seats/{{seatId}}/status` `{ "status": "BLOCKED" }` | `200`, audit row written |
| 44 | `PATCH` | Same `{ "status": "AVAILABLE" }`                                    | `200`, audit row written |
| 45 | `PATCH` | Same `{ "status": "LOCKED" }`                                       | `400` |
| 46 | `PATCH` | Same `{ "status": "INVALID" }`                                      | `400` |
| 47 | `PATCH` | A seat whose status is `BOOKED`                                     | `409` |
| 48 | `PATCH` | Mark an inventory row of an inactive physical seat `AVAILABLE`      | `409` |
| 49 | `PATCH` | Same status endpoint without the admin key                          | `401` |
| 50 | `GET`   | Any trip seat read for a `CANCELLED` trip                           | `409` + `TRIP_CANCELLED` |
| 51 | `GET`   | A trip with no inventory                                            | `200`, `inventoryState: INVENTORY_NOT_INITIALIZED` |
| 52 | `GET`   | An unknown `/api/...` seat path                                     | `404` JSON error |
