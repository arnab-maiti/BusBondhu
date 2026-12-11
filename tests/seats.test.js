import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
  inject,
} from "vitest";
import dotenv from "dotenv";
import {
  GPS_BUS_ID,
  OPERATOR_MAIN_ID,
  OPERATOR_OTHER_ID,
} from "./support/fixtures.js";
import { assertTestDatabaseIdentity } from "./support/database-safety.js";
import { createGuardedTestPrisma } from "./support/test-prisma.js";
import {
  broadcastSeatAvailabilityUpdated,
  broadcastSeatInventoryInitialized,
  getTripSeatRoom,
} from "../src/sockets/seat.socket.js";

dotenv.config({ quiet: true });

const SEAT_BUS_ID = 940108;
const SEAT_TRIP_ID = 940409;
const SEAT_RACE_BUS_ID = 940109;
const SEAT_RACE_TRIP_ID = 940410;
const SEAT_V2_TRIP_ID = 940411;
const MISMATCH_BUS_ID = 940110;
const OTHER_FIXTURE_TRIP_ID = 940401;
const SEAT_BUS_NUMBER = "FIXTURE-SEATS-008";
const SEAT_RACE_BUS_NUMBER = "FIXTURE-SEATS-RACE-009";
const MISMATCH_BUS_NUMBER = "FIXTURE-SEATS-MISMATCH-010";
const SEAT_TRIP_DATE = "2026-12-20";
const RACE_TRIP_DATE = "2026-12-21";
const V2_TRIP_DATE = "2026-12-22";
const DEFAULT_TEST_ADMIN_KEY =
  "test-only-admin-api-key-not-for-production-0123456789";

const SEAT_DEFINITIONS = [
  {
    seatNumber: "A1",
    rowNumber: 1,
    columnNumber: 1,
    deck: 1,
    seatType: "SEATER",
  },
  {
    seatNumber: "A2",
    rowNumber: 1,
    columnNumber: 2,
    deck: 1,
    seatType: "SEATER",
  },
  {
    seatNumber: "B1",
    rowNumber: 2,
    columnNumber: 1,
    deck: 1,
    seatType: "SLEEPER",
  },
  {
    seatNumber: "B2",
    rowNumber: 2,
    columnNumber: 2,
    deck: 1,
    seatType: "LADIES",
  },
  {
    seatNumber: "U1",
    rowNumber: 1,
    columnNumber: 1,
    deck: 2,
    seatType: "ACCESSIBLE",
  },
  {
    seatNumber: "U2",
    rowNumber: 1,
    columnNumber: 2,
    deck: 2,
    seatType: "SEMI_SLEEPER",
  },
];

const RACE_SEAT_DEFINITIONS = [
  {
    seatNumber: "R1",
    rowNumber: 1,
    columnNumber: 1,
    deck: 1,
  },
  {
    seatNumber: "R2",
    rowNumber: 1,
    columnNumber: 2,
    deck: 1,
  },
  {
    seatNumber: "R3",
    rowNumber: 2,
    columnNumber: 1,
    deck: 1,
  },
];

let BASE_URL;
let ADMIN_API_KEY;
let prisma;
let busSeatsByNumber = new Map();
let tripSeatsBySeatNumber = new Map();
let mismatchBusSeatId;

function dateOnly(value) {
  return new Date(`${value}T00:00:00.000Z`);
}

function expectedSummary(overrides = {}) {
  return {
    totalSeats: 0,
    availableSeats: 0,
    lockedSeats: 0,
    bookedSeats: 0,
    blockedSeats: 0,
    bookableSeats: 0,
    inactiveSeats: 0,
    unavailableSeats: 0,
    availabilityPercentage: 0,
    ...overrides,
  };
}

async function api(path, options = {}) {
  const {
    admin = true,
    headers: extraHeaders,
    ...fetchOptions
  } = options;
  const method = (fetchOptions.method ?? "GET").toUpperCase();
  const headers = { ...(extraHeaders ?? {}) };

  if (fetchOptions.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  if (admin && method !== "GET") {
    headers["x-admin-api-key"] =
      headers["x-admin-api-key"] ?? ADMIN_API_KEY;
  }

  const response = await fetch(`${BASE_URL}${path}`, {
    ...fetchOptions,
    headers,
  });

  const body = await response.json();

  return { response, body };
}

async function cleanupSeatFixtures() {
  await assertTestDatabaseIdentity(prisma);

  const tripIds = [
    SEAT_TRIP_ID,
    SEAT_RACE_TRIP_ID,
    SEAT_V2_TRIP_ID,
  ];
  const busIds = [
    SEAT_BUS_ID,
    SEAT_RACE_BUS_ID,
    MISMATCH_BUS_ID,
  ];

  await prisma.tripSeat.deleteMany({
    where: { tripId: { in: tripIds } },
  });
  await prisma.trip.deleteMany({
    where: { id: { in: tripIds } },
  });
  await prisma.busSeat.deleteMany({
    where: { busId: { in: busIds } },
  });
  await prisma.bus.deleteMany({
    where: { id: { in: busIds } },
  });
}

beforeAll(async () => {
  BASE_URL = inject("apiBaseUrl");
  ADMIN_API_KEY =
    process.env.ADMIN_API_KEY ?? DEFAULT_TEST_ADMIN_KEY;
  prisma = await createGuardedTestPrisma();
  await assertTestDatabaseIdentity(prisma);

  // Remove leftovers from an interrupted previous run before recreating the
  // deterministic seat-test fixtures.
  await cleanupSeatFixtures();

  await prisma.bus.createMany({
    data: [
      {
        id: SEAT_BUS_ID,
        busNumber: SEAT_BUS_NUMBER,
        operatorId: OPERATOR_MAIN_ID,
      },
      {
        id: SEAT_RACE_BUS_ID,
        busNumber: SEAT_RACE_BUS_NUMBER,
        operatorId: OPERATOR_MAIN_ID,
      },
      {
        id: MISMATCH_BUS_ID,
        busNumber: MISMATCH_BUS_NUMBER,
        operatorId: OPERATOR_OTHER_ID,
      },
    ],
  });

  await prisma.trip.createMany({
    data: [
      {
        id: SEAT_TRIP_ID,
        busId: SEAT_BUS_ID,
        routeId: 940301,
        journeyDate: dateOnly(SEAT_TRIP_DATE),
        departureTime: new Date(
          `${SEAT_TRIP_DATE}T03:00:00.000Z`
        ),
        arrivalTime: new Date(
          `${SEAT_TRIP_DATE}T07:00:00.000Z`
        ),
      },
      {
        id: SEAT_RACE_TRIP_ID,
        busId: SEAT_RACE_BUS_ID,
        routeId: 940301,
        journeyDate: dateOnly(RACE_TRIP_DATE),
        departureTime: new Date(
          `${RACE_TRIP_DATE}T03:00:00.000Z`
        ),
        arrivalTime: new Date(
          `${RACE_TRIP_DATE}T07:00:00.000Z`
        ),
      },
      {
        id: SEAT_V2_TRIP_ID,
        busId: SEAT_BUS_ID,
        routeId: 940301,
        journeyDate: dateOnly(V2_TRIP_DATE),
        departureTime: new Date(
          `${V2_TRIP_DATE}T03:00:00.000Z`
        ),
        arrivalTime: new Date(
          `${V2_TRIP_DATE}T07:00:00.000Z`
        ),
      },
    ],
  });

  const mismatchSeat = await prisma.busSeat.create({
    data: {
      busId: MISMATCH_BUS_ID,
      seatNumber: "M1",
      rowNumber: 1,
      columnNumber: 1,
      deck: 1,
    },
  });

  mismatchBusSeatId = mismatchSeat.id;
});

afterAll(async () => {
  if (prisma) {
    await cleanupSeatFixtures();
  }

  await prisma?.$disconnect();
});

describe("Phase 4 seat layout and availability", () => {
  it("rejects unauthenticated and invalid administrative seat mutations", async () => {
    const seatPayload = JSON.stringify({
      seats: [
        {
          seatNumber: "AUTH1",
          rowNumber: 1,
          columnNumber: 1,
        },
      ],
    });

    const noKeyCreate = await api(
      `/api/buses/${SEAT_BUS_ID}/seats`,
      {
        method: "POST",
        body: seatPayload,
        admin: false,
      }
    );

    expect(noKeyCreate.response.status).toBe(401);

    const wrongKeyCreate = await api(
      `/api/buses/${SEAT_BUS_ID}/seats`,
      {
        method: "POST",
        body: seatPayload,
        admin: false,
        headers: {
          "x-admin-api-key": "wrong-administrative-key",
        },
      }
    );

    expect(wrongKeyCreate.response.status).toBe(401);

    const passengerTokenCreate = await api(
      `/api/buses/${SEAT_BUS_ID}/seats`,
      {
        method: "POST",
        body: seatPayload,
        admin: false,
        headers: {
          Authorization: "Bearer passenger-token-not-allowed",
        },
      }
    );

    expect(passengerTokenCreate.response.status).toBe(401);

    const noKeyVersion = await api(
      `/api/buses/${SEAT_BUS_ID}/seat-layout/versions`,
      {
        method: "POST",
        body: seatPayload,
        admin: false,
      }
    );

    expect(noKeyVersion.response.status).toBe(401);

    const noKeyInitialize = await api(
      `/api/trips/${SEAT_TRIP_ID}/seats/initialize`,
      {
        method: "POST",
        admin: false,
      }
    );

    expect(noKeyInitialize.response.status).toBe(401);

    const noKeyTripStatus = await api(
      `/api/trips/${SEAT_TRIP_ID}/seats/1/status`,
      {
        method: "PATCH",
        body: JSON.stringify({ status: "BLOCKED" }),
        admin: false,
      }
    );

    expect(noKeyTripStatus.response.status).toBe(401);

    const noKeyBusStatus = await api(
      `/api/buses/${SEAT_BUS_ID}/seats/1/status`,
      {
        method: "PATCH",
        body: JSON.stringify({ isActive: false }),
        admin: false,
      }
    );

    expect(noKeyBusStatus.response.status).toBe(401);
  });

  it("creates physical seats for a bus", async () => {
    const { response, body } = await api(
      `/api/buses/${SEAT_BUS_ID}/seats`,
      {
        method: "POST",
        body: JSON.stringify({ seats: SEAT_DEFINITIONS }),
      }
    );

    expect(response.status).toBe(201);
    expect(body.success).toBe(true);
    expect(body.data.layoutVersion).toBe(1);
    expect(body.data.totalSeats).toBe(6);
    expect(body.data.seats).toHaveLength(6);

    busSeatsByNumber = new Map(
      body.data.seats.map((seat) => [seat.seatNumber, seat])
    );

    expect(busSeatsByNumber.size).toBe(6);
    expect(busSeatsByNumber.get("A1")).toMatchObject({
      busId: SEAT_BUS_ID,
      layoutVersion: 1,
      seatNumber: "A1",
      rowNumber: 1,
      columnNumber: 1,
      deck: 1,
      seatType: "SEATER",
      isActive: true,
    });

    const count = await prisma.busSeat.count({
      where: { busId: SEAT_BUS_ID, layoutVersion: 1 },
    });

    expect(count).toBe(6);
  });

  it("rejects duplicate seat numbers and invalid layout data", async () => {
    const duplicateInPayload = await api(
      `/api/buses/${SEAT_BUS_ID}/seats`,
      {
        method: "POST",
        body: JSON.stringify({
          seats: [
            {
              seatNumber: "D1",
              rowNumber: 5,
              columnNumber: 1,
            },
            {
              seatNumber: "D1",
              rowNumber: 5,
              columnNumber: 2,
            },
          ],
        }),
      }
    );

    expect(duplicateInPayload.response.status).toBe(400);
    expect(duplicateInPayload.body.message).toContain(
      "Duplicate seat number in request"
    );

    const duplicateExisting = await api(
      `/api/buses/${SEAT_BUS_ID}/seats`,
      {
        method: "POST",
        body: JSON.stringify({
          seats: [
            {
              seatNumber: "A1",
              rowNumber: 6,
              columnNumber: 1,
            },
          ],
        }),
      }
    );

    expect(duplicateExisting.response.status).toBe(409);
    expect(duplicateExisting.body.message).toContain(
      "already exists in layout version 1"
    );

    const duplicatePosition = await api(
      `/api/buses/${SEAT_BUS_ID}/seats`,
      {
        method: "POST",
        body: JSON.stringify({
          seats: [
            {
              seatNumber: "D2",
              rowNumber: 1,
              columnNumber: 1,
              deck: 1,
            },
          ],
        }),
      }
    );

    expect(duplicatePosition.response.status).toBe(409);
    expect(duplicatePosition.body.message).toContain(
      "already exists in layout version 1"
    );

    const invalidType = await api(
      `/api/buses/${SEAT_BUS_ID}/seats`,
      {
        method: "POST",
        body: JSON.stringify({
          seats: [
            {
              seatNumber: "D3",
              rowNumber: 7,
              columnNumber: 1,
              seatType: "INVALID",
            },
          ],
        }),
      }
    );

    expect(invalidType.response.status).toBe(400);
    expect(invalidType.body.message).toBe("Invalid seat type");

    const invalidCoordinate = await api(
      `/api/buses/${SEAT_BUS_ID}/seats`,
      {
        method: "POST",
        body: JSON.stringify({
          seats: [
            {
              seatNumber: "D4",
              rowNumber: 0,
              columnNumber: 1,
            },
          ],
        }),
      }
    );

    expect(invalidCoordinate.response.status).toBe(400);
    expect(invalidCoordinate.body.message).toContain(
      "rowNumber must be a positive integer"
    );

    const missingBus = await api("/api/buses/999999/seats", {
      method: "POST",
      body: JSON.stringify({ seats: SEAT_DEFINITIONS }),
    });

    expect(missingBus.response.status).toBe(404);
    expect(missingBus.body.message).toBe("Bus not found");

    const invalidBusId = await api("/api/buses/not-a-number/seats");

    expect(invalidBusId.response.status).toBe(400);
    expect(invalidBusId.body.message).toBe("Invalid bus ID");
  });

  it("retrieves the complete bus seat layout", async () => {
    const { response, body } = await api(
      `/api/buses/${SEAT_BUS_ID}/seats`
    );

    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.data.bus).toEqual({
      id: SEAT_BUS_ID,
      busNumber: SEAT_BUS_NUMBER,
    });
    expect(body.data.layoutVersion).toBe(1);
    expect(body.data.activeLayoutVersion).toBe(1);
    expect(body.data.isActiveLayout).toBe(true);
    expect(body.data.totalSeats).toBe(6);
    expect(body.data.activeSeats).toBe(6);
    expect(body.data.seats).toHaveLength(6);

    const order = body.data.seats.map((seat) => seat.seatNumber);
    expect(order).toEqual(["A1", "A2", "B1", "B2", "U1", "U2"]);

    const single = await api(
      `/api/buses/${SEAT_BUS_ID}/seats/${busSeatsByNumber.get("B1").id}`
    );

    expect(single.response.status).toBe(200);
    expect(single.body.data.seatNumber).toBe("B1");
    expect(single.body.data.layoutVersion).toBe(1);
    expect(single.body.data.bus.id).toBe(SEAT_BUS_ID);

    const otherBus = await api(
      `/api/buses/${GPS_BUS_ID}/seats/${busSeatsByNumber.get("B1").id}`
    );

    expect(otherBus.response.status).toBe(404);
    expect(otherBus.body.message).toBe(
      "Seat not found for this bus"
    );
  });

  it("updates seat metadata and rejects invalid updates", async () => {
    const target = busSeatsByNumber.get("U2");

    const { response, body } = await api(
      `/api/buses/${SEAT_BUS_ID}/seats/${target.id}`,
      {
        method: "PATCH",
        body: JSON.stringify({
          seatNumber: "U9",
          seatType: "SLEEPER",
        }),
      }
    );

    expect(response.status).toBe(200);
    expect(body.data.seatNumber).toBe("U9");
    expect(body.data.seatType).toBe("SLEEPER");

    busSeatsByNumber.delete("U2");
    busSeatsByNumber.set("U9", body.data);

    const invalidType = await api(
      `/api/buses/${SEAT_BUS_ID}/seats/${target.id}`,
      {
        method: "PATCH",
        body: JSON.stringify({ seatType: "INVALID" }),
      }
    );

    expect(invalidType.response.status).toBe(400);
    expect(invalidType.body.message).toBe("Invalid seat type");

    const duplicateNumber = await api(
      `/api/buses/${SEAT_BUS_ID}/seats/${target.id}`,
      {
        method: "PATCH",
        body: JSON.stringify({ seatNumber: "A1" }),
      }
    );

    expect(duplicateNumber.response.status).toBe(409);
    expect(duplicateNumber.body.message).toContain(
      "already exists in layout version 1"
    );

    const statusThroughMetadata = await api(
      `/api/buses/${SEAT_BUS_ID}/seats/${target.id}`,
      {
        method: "PATCH",
        body: JSON.stringify({ isActive: false }),
      }
    );

    expect(statusThroughMetadata.response.status).toBe(400);
    expect(statusThroughMetadata.body.message).toContain(
      "seat status endpoint"
    );

    const emptyUpdate = await api(
      `/api/buses/${SEAT_BUS_ID}/seats/${target.id}`,
      {
        method: "PATCH",
        body: JSON.stringify({}),
      }
    );

    expect(emptyUpdate.response.status).toBe(400);

    const otherBus = await api(
      `/api/buses/${GPS_BUS_ID}/seats/${target.id}`,
      {
        method: "PATCH",
        body: JSON.stringify({ seatType: "SEATER" }),
      }
    );

    expect(otherBus.response.status).toBe(404);
  });

  it("activates and deactivates a physical seat", async () => {
    const target = busSeatsByNumber.get("U1");

    const deactivate = await api(
      `/api/buses/${SEAT_BUS_ID}/seats/${target.id}/status`,
      {
        method: "PATCH",
        body: JSON.stringify({ isActive: false }),
      }
    );

    expect(deactivate.response.status).toBe(200);
    expect(deactivate.body.data.isActive).toBe(false);

    const detail = await api(
      `/api/buses/${SEAT_BUS_ID}/seats/${target.id}`
    );

    expect(detail.body.data.isActive).toBe(false);

    const activate = await api(
      `/api/buses/${SEAT_BUS_ID}/seats/${target.id}/status`,
      {
        method: "PATCH",
        body: JSON.stringify({ isActive: true }),
      }
    );

    expect(activate.response.status).toBe(200);
    expect(activate.body.data.isActive).toBe(true);

    const invalidStatus = await api(
      `/api/buses/${SEAT_BUS_ID}/seats/${target.id}/status`,
      {
        method: "PATCH",
        body: JSON.stringify({ isActive: "yes" }),
      }
    );

    expect(invalidStatus.response.status).toBe(400);
    expect(invalidStatus.body.message).toBe(
      "isActive must be a boolean"
    );

    const otherBus = await api(
      `/api/buses/${GPS_BUS_ID}/seats/${target.id}/status`,
      {
        method: "PATCH",
        body: JSON.stringify({ isActive: false }),
      }
    );

    expect(otherBus.response.status).toBe(404);
  });

  it("initializes trip inventory from active physical seats", async () => {
    // Deactivate one seat after layout management tests so initialization
    // proves that only active seats are snapshotted into trip inventory.
    const inactive = busSeatsByNumber.get("B1");

    const deactivate = await api(
      `/api/buses/${SEAT_BUS_ID}/seats/${inactive.id}/status`,
      {
        method: "PATCH",
        body: JSON.stringify({ isActive: false }),
      }
    );

    expect(deactivate.response.status).toBe(200);

    const { response, body } = await api(
      `/api/trips/${SEAT_TRIP_ID}/seats/initialize`,
      { method: "POST" }
    );

    expect(response.status).toBe(201);
    expect(body.success).toBe(true);
    expect(body.data.trip.id).toBe(SEAT_TRIP_ID);
    expect(body.data.layoutVersion).toBe(1);
    expect(body.data.summary).toEqual(
      expectedSummary({
        totalSeats: 5,
        availableSeats: 5,
        bookableSeats: 5,
        availabilityPercentage: 100,
      })
    );

    const count = await prisma.tripSeat.count({
      where: { tripId: SEAT_TRIP_ID },
    });

    expect(count).toBe(5);

    // Reactivating the physical seat must not rewrite existing inventory.
    const reactivate = await api(
      `/api/buses/${SEAT_BUS_ID}/seats/${inactive.id}/status`,
      {
        method: "PATCH",
        body: JSON.stringify({ isActive: true }),
      }
    );

    expect(reactivate.response.status).toBe(200);

    const availability = await api(
      `/api/trips/${SEAT_TRIP_ID}/seats`
    );

    expect(availability.body.data.summary.totalSeats).toBe(5);

    tripSeatsBySeatNumber = new Map(
      availability.body.data.seats.map((seat) => [
        seat.seatNumber,
        seat,
      ])
    );

    expect(tripSeatsBySeatNumber.has("B1")).toBe(false);
    expect(tripSeatsBySeatNumber.size).toBe(5);
  });

  it("rejects duplicate trip inventory initialization", async () => {
    const { response, body } = await api(
      `/api/trips/${SEAT_TRIP_ID}/seats/initialize`,
      { method: "POST" }
    );

    expect(response.status).toBe(409);
    expect(body.success).toBe(false);
    expect(body.message).toContain("already initialized");
    expect(body.code).toBe("INVENTORY_ALREADY_INITIALIZED");
  });

  it("retrieves trip seat availability with summary counts", async () => {
    const { response, body } = await api(
      `/api/trips/${SEAT_TRIP_ID}/seats`
    );

    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.data.initialized).toBe(true);
    expect(body.data.inventoryState).toBe("INITIALIZED");
    expect(body.data.trip.id).toBe(SEAT_TRIP_ID);
    expect(body.data.trip.bus).toEqual({
      id: SEAT_BUS_ID,
      busNumber: SEAT_BUS_NUMBER,
    });
    expect(body.data.summary).toEqual(
      expectedSummary({
        totalSeats: 5,
        availableSeats: 5,
        bookableSeats: 5,
        availabilityPercentage: 100,
      })
    );
    expect(body.data.totalReturned).toBe(5);
    expect(body.data.seats).toHaveLength(5);

    for (const seat of body.data.seats) {
      expect(seat).toMatchObject({
        tripId: SEAT_TRIP_ID,
        status: "AVAILABLE",
        layoutVersion: 1,
        bookable: true,
        isActive: true,
      });
      expect(typeof seat.id).toBe("number");
      expect(typeof seat.seatId).toBe("number");
      expect(typeof seat.seatNumber).toBe("string");
      expect(typeof seat.seatType).toBe("string");
      expect(typeof seat.rowNumber).toBe("number");
      expect(typeof seat.columnNumber).toBe("number");
      expect([1, 2]).toContain(seat.deck);
    }

    expect(
      body.data.seats.map((seat) => seat.seatNumber)
    ).toEqual(["A1", "A2", "B2", "U1", "U9"]);
  });

  it("returns a lightweight availability summary", async () => {
    const { response, body } = await api(
      `/api/trips/${SEAT_TRIP_ID}/seats/availability`
    );

    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.data).toEqual({
      tripId: SEAT_TRIP_ID,
      tripStatus: "SCHEDULED",
      initialized: true,
      inventoryState: "INITIALIZED",
      summary: expectedSummary({
        totalSeats: 5,
        availableSeats: 5,
        bookableSeats: 5,
        availabilityPercentage: 100,
      }),
    });

    const missingTrip = await api(
      "/api/trips/999999/seats/availability"
    );

    expect(missingTrip.response.status).toBe(404);
    expect(missingTrip.body.message).toBe("Trip not found");

    const invalidTrip = await api(
      "/api/trips/not-a-number/seats/availability"
    );

    expect(invalidTrip.response.status).toBe(400);
    expect(invalidTrip.body.message).toBe("Invalid trip ID");
  });

  it("filters trip seats by type, status and deck", async () => {
    const byType = await api(
      `/api/trips/${SEAT_TRIP_ID}/seats?seatType=LADIES`
    );

    expect(byType.response.status).toBe(200);
    expect(byType.body.data.totalReturned).toBe(1);
    expect(byType.body.data.seats[0].seatNumber).toBe("B2");
    expect(byType.body.data.filters.seatType).toBe("LADIES");

    const byDeck = await api(
      `/api/trips/${SEAT_TRIP_ID}/seats?deck=2`
    );

    expect(byDeck.response.status).toBe(200);
    expect(byDeck.body.data.totalReturned).toBe(2);
    expect(
      byDeck.body.data.seats.map((seat) => seat.seatNumber)
    ).toEqual(["U1", "U9"]);

    const byStatus = await api(
      `/api/trips/${SEAT_TRIP_ID}/seats?status=AVAILABLE`
    );

    expect(byStatus.response.status).toBe(200);
    expect(byStatus.body.data.totalReturned).toBe(5);

    const combined = await api(
      `/api/trips/${SEAT_TRIP_ID}/seats?seatType=SEATER&deck=1`
    );

    expect(combined.response.status).toBe(200);
    expect(combined.body.data.totalReturned).toBe(2);
    expect(
      combined.body.data.seats.map((seat) => seat.seatNumber)
    ).toEqual(["A1", "A2"]);

    const bookedFilter = await api(
      `/api/trips/${SEAT_TRIP_ID}/seats?status=BOOKED`
    );

    expect(bookedFilter.body.data.totalReturned).toBe(0);
    expect(bookedFilter.body.data.summary.totalSeats).toBe(5);

    for (const query of [
      "seatType=INVALID",
      "status=INVALID",
      "deck=0",
      "deck=abc",
      "deck=3",
    ]) {
      const invalid = await api(
        `/api/trips/${SEAT_TRIP_ID}/seats?${query}`
      );

      expect(invalid.response.status).toBe(400);
      expect(invalid.body.success).toBe(false);
    }
  });

  it("retrieves an individual trip seat and rejects invalid combinations", async () => {
    const target = tripSeatsBySeatNumber.get("B2");

    const { response, body } = await api(
      `/api/trips/${SEAT_TRIP_ID}/seats/${target.id}`
    );

    expect(response.status).toBe(200);
    expect(body.data.id).toBe(target.id);
    expect(body.data.tripId).toBe(SEAT_TRIP_ID);
    expect(body.data.seatNumber).toBe("B2");
    expect(body.data.seatType).toBe("LADIES");
    expect(body.data.status).toBe("AVAILABLE");
    expect(body.data.layoutVersion).toBe(1);
    expect(body.data.bookable).toBe(true);
    expect(body.data.seat.id).toBe(target.seatId);
    expect(body.data.trip.id).toBe(SEAT_TRIP_ID);

    const invalidSeatId = await api(
      `/api/trips/${SEAT_TRIP_ID}/seats/not-a-number`
    );

    expect(invalidSeatId.response.status).toBe(400);
    expect(invalidSeatId.body.message).toBe("Invalid seat ID");

    const fromAnotherTrip = await api(
      `/api/trips/${OTHER_FIXTURE_TRIP_ID}/seats/${target.id}`
    );

    expect(fromAnotherTrip.response.status).toBe(404);
    expect(fromAnotherTrip.body.message).toBe(
      "Seat not found for this trip"
    );

    const missingTrip = await api(
      `/api/trips/999999/seats/${target.id}`
    );

    expect(missingTrip.response.status).toBe(404);
    expect(missingTrip.body.message).toBe("Trip not found");
  });

  it("blocks an available seat, restores it, and records audit rows", async () => {
    const target = tripSeatsBySeatNumber.get("A1");

    const block = await api(
      `/api/trips/${SEAT_TRIP_ID}/seats/${target.id}/status`,
      {
        method: "PATCH",
        body: JSON.stringify({ status: "BLOCKED" }),
      }
    );

    expect(block.response.status).toBe(200);
    expect(block.body.data.status).toBe("BLOCKED");
    expect(block.body.data.bookable).toBe(false);

    const availability = await api(
      `/api/trips/${SEAT_TRIP_ID}/seats`
    );

    expect(availability.body.data.summary).toEqual(
      expectedSummary({
        totalSeats: 5,
        availableSeats: 4,
        blockedSeats: 1,
        bookableSeats: 4,
        unavailableSeats: 1,
        availabilityPercentage: 80,
      })
    );

    const blockedOnly = await api(
      `/api/trips/${SEAT_TRIP_ID}/seats?status=BLOCKED`
    );

    expect(blockedOnly.body.data.totalReturned).toBe(1);
    expect(blockedOnly.body.data.seats[0].seatNumber).toBe("A1");

    const restore = await api(
      `/api/trips/${SEAT_TRIP_ID}/seats/${target.id}/status`,
      {
        method: "PATCH",
        body: JSON.stringify({ status: "AVAILABLE" }),
      }
    );

    expect(restore.response.status).toBe(200);
    expect(restore.body.data.status).toBe("AVAILABLE");
    expect(restore.body.data.bookable).toBe(true);

    const audits = await prisma.seatStatusAudit.findMany({
      where: { tripSeatId: target.id },
      orderBy: { id: "asc" },
    });

    expect(audits).toHaveLength(2);
    expect(audits[0]).toMatchObject({
      previousStatus: "AVAILABLE",
      newStatus: "BLOCKED",
      actor: "admin-api-key",
    });
    expect(audits[1]).toMatchObject({
      previousStatus: "BLOCKED",
      newStatus: "AVAILABLE",
      actor: "admin-api-key",
    });
  });

  it("rejects manual modification of booked seats", async () => {
    const target = tripSeatsBySeatNumber.get("A2");

    await prisma.tripSeat.update({
      where: { id: target.id },
      data: { status: "BOOKED" },
    });

    const block = await api(
      `/api/trips/${SEAT_TRIP_ID}/seats/${target.id}/status`,
      {
        method: "PATCH",
        body: JSON.stringify({ status: "BLOCKED" }),
      }
    );

    expect(block.response.status).toBe(409);
    expect(block.body.message).toBe(
      "Booked seats cannot be modified manually"
    );

    const available = await api(
      `/api/trips/${SEAT_TRIP_ID}/seats/${target.id}/status`,
      {
        method: "PATCH",
        body: JSON.stringify({ status: "AVAILABLE" }),
      }
    );

    expect(available.response.status).toBe(409);

    await prisma.tripSeat.update({
      where: { id: target.id },
      data: { status: "AVAILABLE" },
    });
  });

  it("rejects manual modification of locked seats and invalid statuses", async () => {
    const target = tripSeatsBySeatNumber.get("B2");

    await prisma.tripSeat.update({
      where: { id: target.id },
      data: { status: "LOCKED" },
    });

    const block = await api(
      `/api/trips/${SEAT_TRIP_ID}/seats/${target.id}/status`,
      {
        method: "PATCH",
        body: JSON.stringify({ status: "BLOCKED" }),
      }
    );

    expect(block.response.status).toBe(409);
    expect(block.body.message).toBe(
      "Locked seats cannot be modified manually"
    );

    const manualLock = await api(
      `/api/trips/${SEAT_TRIP_ID}/seats/${target.id}/status`,
      {
        method: "PATCH",
        body: JSON.stringify({ status: "LOCKED" }),
      }
    );

    expect(manualLock.response.status).toBe(400);
    expect(manualLock.body.message).toBe(
      "Only AVAILABLE or BLOCKED status can be set manually"
    );

    await prisma.tripSeat.update({
      where: { id: target.id },
      data: { status: "AVAILABLE" },
    });

    const invalidStatus = await api(
      `/api/trips/${SEAT_TRIP_ID}/seats/${target.id}/status`,
      {
        method: "PATCH",
        body: JSON.stringify({ status: "INVALID" }),
      }
    );

    expect(invalidStatus.response.status).toBe(400);
    expect(invalidStatus.body.message).toBe("Invalid seat status");

    const missingStatus = await api(
      `/api/trips/${SEAT_TRIP_ID}/seats/${target.id}/status`,
      {
        method: "PATCH",
        body: JSON.stringify({}),
      }
    );

    expect(missingStatus.response.status).toBe(400);
    expect(missingStatus.body.message).toBe("status is required");

    const fromAnotherTrip = await api(
      `/api/trips/${OTHER_FIXTURE_TRIP_ID}/seats/${target.id}/status`,
      {
        method: "PATCH",
        body: JSON.stringify({ status: "BLOCKED" }),
      }
    );

    expect(fromAnotherTrip.response.status).toBe(404);

    const missingTrip = await api(
      "/api/trips/999999/seats/1/status",
      {
        method: "PATCH",
        body: JSON.stringify({ status: "BLOCKED" }),
      }
    );

    expect(missingTrip.response.status).toBe(404);
    expect(missingTrip.body.message).toBe("Trip not found");
  });

  it("returns a clear state when trip inventory is not initialized", async () => {
    const { response, body } = await api(
      `/api/trips/${OTHER_FIXTURE_TRIP_ID}/seats`
    );

    expect(response.status).toBe(200);
    expect(body.data.initialized).toBe(false);
    expect(body.data.inventoryState).toBe(
      "INVENTORY_NOT_INITIALIZED"
    );
    expect(body.data.summary).toEqual(expectedSummary());
    expect(body.data.totalReturned).toBe(0);
    expect(body.data.seats).toEqual([]);
  });

  it("validates missing trips and missing active seats", async () => {
    const missingTripAvailability = await api(
      "/api/trips/999999/seats"
    );

    expect(missingTripAvailability.response.status).toBe(404);
    expect(missingTripAvailability.body.message).toBe(
      "Trip not found"
    );

    const missingTripInitialize = await api(
      "/api/trips/999999/seats/initialize",
      { method: "POST" }
    );

    expect(missingTripInitialize.response.status).toBe(404);
    expect(missingTripInitialize.body.message).toBe("Trip not found");

    const invalidTripId = await api("/api/trips/abc/seats");

    expect(invalidTripId.response.status).toBe(400);
    expect(invalidTripId.body.message).toBe("Invalid trip ID");

    // The fixture trip's bus has no physical seats.
    const noActiveSeats = await api(
      `/api/trips/${OTHER_FIXTURE_TRIP_ID}/seats/initialize`,
      { method: "POST" }
    );

    expect(noActiveSeats.response.status).toBe(400);
    expect(noActiveSeats.body.message).toBe(
      "Bus has no active seats to initialize"
    );
    expect(noActiveSeats.body.code).toBe("NO_ACTIVE_SEATS");
  });

  it("does not expose inactive physical seats as bookable", async () => {
    const target = busSeatsByNumber.get("A1");

    const deactivate = await api(
      `/api/buses/${SEAT_BUS_ID}/seats/${target.id}/status`,
      {
        method: "PATCH",
        body: JSON.stringify({ isActive: false }),
      }
    );

    expect(deactivate.response.status).toBe(200);

    const availability = await api(
      `/api/trips/${SEAT_TRIP_ID}/seats`
    );
    const seat = availability.body.data.seats.find(
      (item) => item.seatNumber === "A1"
    );

    expect(seat).toMatchObject({
      status: "AVAILABLE",
      isActive: false,
      bookable: false,
    });
    expect(availability.body.data.summary).toEqual(
      expectedSummary({
        totalSeats: 5,
        availableSeats: 5,
        bookableSeats: 4,
        inactiveSeats: 1,
        unavailableSeats: 1,
        availabilityPercentage: 80,
      })
    );

    const markAvailable = await api(
      `/api/trips/${SEAT_TRIP_ID}/seats/${seat.id}/status`,
      {
        method: "PATCH",
        body: JSON.stringify({ status: "AVAILABLE" }),
      }
    );

    expect(markAvailable.response.status).toBe(409);
    expect(markAvailable.body.message).toBe(
      "Inactive physical seats cannot be marked available"
    );

    const reactivate = await api(
      `/api/buses/${SEAT_BUS_ID}/seats/${target.id}/status`,
      {
        method: "PATCH",
        body: JSON.stringify({ isActive: true }),
      }
    );

    expect(reactivate.response.status).toBe(200);
  });

  it("prevents metadata changes to seats referenced by trip inventory", async () => {
    const referenced = busSeatsByNumber.get("A2");

    const renameReferenced = await api(
      `/api/buses/${SEAT_BUS_ID}/seats/${referenced.id}`,
      {
        method: "PATCH",
        body: JSON.stringify({ seatNumber: "A2X" }),
      }
    );

    expect(renameReferenced.response.status).toBe(409);
    expect(renameReferenced.body.message).toContain(
      "referenced by trip inventory"
    );

    const changeReferencedType = await api(
      `/api/buses/${SEAT_BUS_ID}/seats/${referenced.id}`,
      {
        method: "PATCH",
        body: JSON.stringify({ seatType: "SLEEPER" }),
      }
    );

    expect(changeReferencedType.response.status).toBe(409);

    // B1 was never snapshotted because it was inactive at initialization time.
    const unreferenced = busSeatsByNumber.get("B1");

    const renameUnreferenced = await api(
      `/api/buses/${SEAT_BUS_ID}/seats/${unreferenced.id}`,
      {
        method: "PATCH",
        body: JSON.stringify({ seatNumber: "B1X" }),
      }
    );

    expect(renameUnreferenced.response.status).toBe(200);
    expect(renameUnreferenced.body.data.seatNumber).toBe("B1X");

    const renameBack = await api(
      `/api/buses/${SEAT_BUS_ID}/seats/${unreferenced.id}`,
      {
        method: "PATCH",
        body: JSON.stringify({ seatNumber: "B1" }),
      }
    );

    expect(renameBack.response.status).toBe(200);
    expect(renameBack.body.data.seatNumber).toBe("B1");
  });

  it("creates a new layout version without corrupting existing inventory", async () => {
    const v2Definitions = [
      {
        seatNumber: "A1",
        rowNumber: 1,
        columnNumber: 1,
        seatType: "SEATER",
      },
      {
        seatNumber: "A2",
        rowNumber: 1,
        columnNumber: 2,
        seatType: "SLEEPER",
      },
    ];

    const { response, body } = await api(
      `/api/buses/${SEAT_BUS_ID}/seat-layout/versions`,
      {
        method: "POST",
        body: JSON.stringify({ seats: v2Definitions }),
      }
    );

    expect(response.status).toBe(201);
    expect(body.success).toBe(true);
    expect(body.data.layoutVersion).toBe(2);
    expect(body.data.activeLayoutVersion).toBe(2);
    expect(body.data.totalSeats).toBe(2);

    const v2Seats = new Map(
      body.data.seats.map((seat) => [seat.seatNumber, seat])
    );

    expect(v2Seats.get("A1").layoutVersion).toBe(2);
    expect(v2Seats.get("A1").id).not.toBe(
      busSeatsByNumber.get("A1").id
    );

    const activeLayout = await api(
      `/api/buses/${SEAT_BUS_ID}/seats`
    );

    expect(activeLayout.body.data.layoutVersion).toBe(2);
    expect(activeLayout.body.data.activeLayoutVersion).toBe(2);
    expect(activeLayout.body.data.isActiveLayout).toBe(true);
    expect(activeLayout.body.data.totalSeats).toBe(2);
    expect(
      activeLayout.body.data.seats.map((seat) => seat.seatNumber)
    ).toEqual(["A1", "A2"]);

    const versionOne = await api(
      `/api/buses/${SEAT_BUS_ID}/seats?layoutVersion=1`
    );

    expect(versionOne.response.status).toBe(200);
    expect(versionOne.body.data.layoutVersion).toBe(1);
    expect(versionOne.body.data.activeLayoutVersion).toBe(2);
    expect(versionOne.body.data.isActiveLayout).toBe(false);
    expect(versionOne.body.data.totalSeats).toBe(6);

    const missingVersion = await api(
      `/api/buses/${SEAT_BUS_ID}/seats?layoutVersion=99`
    );

    expect(missingVersion.response.status).toBe(404);

    const invalidVersion = await api(
      `/api/buses/${SEAT_BUS_ID}/seats?layoutVersion=abc`
    );

    expect(invalidVersion.response.status).toBe(400);

    const emptyVersion = await api(
      `/api/buses/${SEAT_BUS_ID}/seat-layout/versions`,
      {
        method: "POST",
        body: JSON.stringify({ seats: [] }),
      }
    );

    expect(emptyVersion.response.status).toBe(400);

    const missingBusVersion = await api(
      "/api/buses/999999/seat-layout/versions",
      {
        method: "POST",
        body: JSON.stringify({ seats: v2Definitions }),
      }
    );

    expect(missingBusVersion.response.status).toBe(404);

    // Existing inventory still points at version 1 seats.
    const oldInventory = await api(
      `/api/trips/${SEAT_TRIP_ID}/seats`
    );

    expect(oldInventory.body.data.summary.totalSeats).toBe(5);

    const oldA1 = oldInventory.body.data.seats.find(
      (seat) => seat.seatNumber === "A1"
    );

    expect(oldA1.seatId).toBe(busSeatsByNumber.get("A1").id);
    expect(oldA1.seatId).not.toBe(v2Seats.get("A1").id);
    expect(oldA1.layoutVersion).toBe(1);

    // A trip initialized after the version switch uses version 2.
    const initializeV2 = await api(
      `/api/trips/${SEAT_V2_TRIP_ID}/seats/initialize`,
      { method: "POST" }
    );

    expect(initializeV2.response.status).toBe(201);
    expect(initializeV2.body.data.layoutVersion).toBe(2);
    expect(initializeV2.body.data.summary).toEqual(
      expectedSummary({
        totalSeats: 2,
        availableSeats: 2,
        bookableSeats: 2,
        availabilityPercentage: 100,
      })
    );

    const v2Inventory = await api(
      `/api/trips/${SEAT_V2_TRIP_ID}/seats`
    );

    expect(v2Inventory.body.data.summary.totalSeats).toBe(2);
    expect(
      v2Inventory.body.data.seats.map((seat) => seat.seatNumber)
    ).toEqual(["A1", "A2"]);
    expect(
      v2Inventory.body.data.seats.map((seat) => seat.seatId)
    ).toEqual([v2Seats.get("A1").id, v2Seats.get("A2").id]);

    const duplicateV2 = await api(
      `/api/trips/${SEAT_V2_TRIP_ID}/seats/initialize`,
      { method: "POST" }
    );

    expect(duplicateV2.response.status).toBe(409);
  });

  it("rejects inventory reads and writes for cancelled trips", async () => {
    await prisma.trip.update({
      where: { id: SEAT_TRIP_ID },
      data: { status: "CANCELLED" },
    });

    const seats = await api(`/api/trips/${SEAT_TRIP_ID}/seats`);

    expect(seats.response.status).toBe(409);
    expect(seats.body.code).toBe("TRIP_CANCELLED");
    expect(seats.body.message).toBe("Trip is cancelled");

    const availability = await api(
      `/api/trips/${SEAT_TRIP_ID}/seats/availability`
    );

    expect(availability.response.status).toBe(409);
    expect(availability.body.code).toBe("TRIP_CANCELLED");

    const single = await api(
      `/api/trips/${SEAT_TRIP_ID}/seats/${tripSeatsBySeatNumber.get("A1").id}`
    );

    expect(single.response.status).toBe(409);
    expect(single.body.code).toBe("TRIP_CANCELLED");

    const initialize = await api(
      `/api/trips/${SEAT_TRIP_ID}/seats/initialize`,
      { method: "POST" }
    );

    expect(initialize.response.status).toBe(409);
    expect(initialize.body.code).toBe("TRIP_CANCELLED");

    const update = await api(
      `/api/trips/${SEAT_TRIP_ID}/seats/${tripSeatsBySeatNumber.get("A1").id}/status`,
      {
        method: "PATCH",
        body: JSON.stringify({ status: "BLOCKED" }),
      }
    );

    expect(update.response.status).toBe(409);
    expect(update.body.code).toBe("TRIP_CANCELLED");

    await prisma.trip.update({
      where: { id: SEAT_TRIP_ID },
      data: { status: "SCHEDULED" },
    });
  });

  it("initializes concurrent requests exactly once", async () => {
    const createSeats = await api(
      `/api/buses/${SEAT_RACE_BUS_ID}/seats`,
      {
        method: "POST",
        body: JSON.stringify({ seats: RACE_SEAT_DEFINITIONS }),
      }
    );

    expect(createSeats.response.status).toBe(201);
    expect(createSeats.body.data.totalSeats).toBe(3);

    const [first, second] = await Promise.all([
      api(`/api/trips/${SEAT_RACE_TRIP_ID}/seats/initialize`, {
        method: "POST",
      }),
      api(`/api/trips/${SEAT_RACE_TRIP_ID}/seats/initialize`, {
        method: "POST",
      }),
    ]);

    const statuses = [
      first.response.status,
      second.response.status,
    ].sort((a, b) => a - b);

    expect(statuses).toEqual([201, 409]);

    const inventory = await prisma.tripSeat.findMany({
      where: { tripId: SEAT_RACE_TRIP_ID },
      select: { busSeatId: true },
    });

    expect(inventory).toHaveLength(3);
    expect(
      new Set(inventory.map((row) => row.busSeatId)).size
    ).toBe(3);
  });

  it("enforces database relationships and constraints", async () => {
    await expect(
      prisma.busSeat.create({
        data: {
          busId: SEAT_BUS_ID,
          layoutVersion: 1,
          seatNumber: "A1",
          rowNumber: 9,
          columnNumber: 9,
          deck: 1,
        },
      })
    ).rejects.toMatchObject({ code: "P2002" });

    const inventory = await prisma.tripSeat.findMany({
      where: { tripId: SEAT_TRIP_ID },
      include: { busSeat: true },
    });

    expect(inventory).toHaveLength(5);
    expect(
      inventory.every(
        (item) => item.busSeat.busId === SEAT_BUS_ID
      )
    ).toBe(true);
    expect(
      new Set(inventory.map((item) => item.busSeatId)).size
    ).toBe(5);
    expect(
      inventory.some((item) => item.busSeat.seatNumber === "B1")
    ).toBe(false);

    await expect(
      prisma.tripSeat.create({
        data: {
          tripId: SEAT_TRIP_ID,
          busSeatId: inventory[0].busSeatId,
        },
      })
    ).rejects.toMatchObject({ code: "P2002" });

    // The trigger rejects inventory for a seat belonging to another bus.
    await expect(
      prisma.tripSeat.create({
        data: {
          tripId: SEAT_TRIP_ID,
          busSeatId: mismatchBusSeatId,
        },
      })
    ).rejects.toThrow(/must belong to the trip bus/i);

    const discrepancyCount = await prisma.tripSeat.count({
      where: {
        tripId: SEAT_TRIP_ID,
        busSeatId: mismatchBusSeatId,
      },
    });

    expect(discrepancyCount).toBe(0);

    const physicalB1 = await prisma.busSeat.findUnique({
      where: { id: busSeatsByNumber.get("B1").id },
      select: { isActive: true, layoutVersion: true },
    });

    expect(physicalB1).toEqual({
      isActive: true,
      layoutVersion: 1,
    });
  });

  it("broadcasts minimal seat payloads only after successful mutations", () => {
    expect(getTripSeatRoom(SEAT_TRIP_ID)).toBe(
      `trip:${SEAT_TRIP_ID}:seats`
    );

    const calls = [];
    const fakeIo = {
      to(room) {
        return {
          emit(event, payload) {
            calls.push({ room, event, payload });
          },
        };
      },
    };

    const emitted = broadcastSeatAvailabilityUpdated(fakeIo, {
      tripId: SEAT_TRIP_ID,
      seatId: 501,
      seatNumber: "A1",
      status: "BLOCKED",
      bookable: false,
      updatedAt: "2026-12-20T00:00:00.000Z",
    });

    expect(emitted).toBe(true);
    expect(calls[0]).toEqual({
      room: `trip:${SEAT_TRIP_ID}:seats`,
      event: "seatAvailabilityUpdated",
      payload: {
        tripId: SEAT_TRIP_ID,
        seatId: 501,
        seatNumber: "A1",
        status: "BLOCKED",
        bookable: false,
        updatedAt: "2026-12-20T00:00:00.000Z",
      },
    });

    const availabilityPayload = calls[0].payload;
    expect(availabilityPayload).not.toHaveProperty("passengerId");
    expect(availabilityPayload).not.toHaveProperty("email");
    expect(availabilityPayload).not.toHaveProperty("phone");
    expect(availabilityPayload).not.toHaveProperty("bookingId");

    const initialized = broadcastSeatInventoryInitialized(fakeIo, {
      tripId: SEAT_TRIP_ID,
      layoutVersion: 1,
      totalSeats: 5,
      initializedAt: "2026-12-20T00:00:00.000Z",
    });

    expect(initialized).toBe(true);
    expect(calls[1]).toEqual({
      room: `trip:${SEAT_TRIP_ID}:seats`,
      event: "seatInventoryInitialized",
      payload: {
        tripId: SEAT_TRIP_ID,
        layoutVersion: 1,
        totalSeats: 5,
        initializedAt: "2026-12-20T00:00:00.000Z",
      },
    });

    expect(
      broadcastSeatAvailabilityUpdated(null, {
        tripId: SEAT_TRIP_ID,
        seatId: 501,
        seatNumber: "A1",
        status: "BLOCKED",
        bookable: false,
      })
    ).toBe(false);
  });
});
