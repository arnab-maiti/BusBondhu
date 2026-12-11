import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
  inject,
} from "vitest";
import {
  OPERATOR_MAIN_ID,
  OPERATOR_OTHER_ID,
} from "./support/fixtures.js";
import { createGuardedTestPrisma } from "./support/test-prisma.js";

const DEFAULT_TEST_ADMIN_KEY =
  "test-only-admin-api-key-not-for-production-0123456789";

const MAIN_BUS_ID = 940102;
const ALT_BUS_ID = 940103;
const INACTIVE_ROUTE_BUS_ID = 940105;
const OTHER_OPERATOR_BUS_ID = 940106;
const BUS_WITH_SEATS_ID = 940120;

const MAIN_ROUTE_ID = 940301;
const INACTIVE_ROUTE_ID = 940302;

const TEST_BUS_IDS = [
  MAIN_BUS_ID,
  ALT_BUS_ID,
  INACTIVE_ROUTE_BUS_ID,
  OTHER_OPERATOR_BUS_ID,
  BUS_WITH_SEATS_ID,
];
const TEST_DATE_START = new Date("2033-01-01T00:00:00.000Z");
const TEST_DATE_END = new Date("2033-02-01T00:00:00.000Z");

let BASE_URL;
let ADMIN_API_KEY;
let prisma;
let busSeatId;
const createdTripIds = new Set();

function at(date, hour, minute = 0) {
  const hh = String(hour).padStart(2, "0");
  const mm = String(minute).padStart(2, "0");

  return `${date}T${hh}:${mm}:00.000Z`;
}

function buildTrip(overrides = {}) {
  return {
    busId: MAIN_BUS_ID,
    routeId: MAIN_ROUTE_ID,
    journeyDate: "2033-01-10",
    departureTime: at("2033-01-10", 1),
    arrivalTime: at("2033-01-10", 3),
    ...overrides,
  };
}

function queryString(params) {
  const paramsObject = new URLSearchParams();

  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) {
      paramsObject.set(key, String(value));
    }
  }

  return paramsObject.toString();
}

function parseJsonBody(text) {
  if (!text) {
    return null;
  }

  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function api(path, options = {}) {
  const {
    method = "GET",
    body,
    admin = false,
    headers = {},
  } = options;
  const requestHeaders = { ...headers };

  if (body !== undefined) {
    requestHeaders["content-type"] = "application/json";
  }

  if (admin) {
    requestHeaders["x-admin-api-key"] = ADMIN_API_KEY;
  }

  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: requestHeaders,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();

  return { response, body: parseJsonBody(text) };
}

async function createTripApi(data, options = {}) {
  const result = await api("/api/trips", {
    method: "POST",
    body: data,
    admin: options.admin ?? true,
    headers: options.headers,
  });

  if (result.response.status === 201 && result.body?.data?.id) {
    createdTripIds.add(result.body.data.id);
  }

  return result;
}

async function createDirectTrip({
  busId = MAIN_BUS_ID,
  routeId = MAIN_ROUTE_ID,
  date = "2033-01-10",
  startHour = 1,
  endHour = 3,
  status = "SCHEDULED",
}) {
  const trip = await prisma.trip.create({
    data: {
      busId,
      routeId,
      journeyDate: new Date(`${date}T00:00:00.000Z`),
      departureTime: new Date(at(date, startHour)),
      arrivalTime: new Date(at(date, endHour)),
      status,
    },
  });

  createdTripIds.add(trip.id);

  return trip;
}

async function setTripStatus(tripId, status) {
  return prisma.trip.update({
    where: { id: tripId },
    data: { status },
  });
}

beforeAll(async () => {
  BASE_URL = inject("apiBaseUrl");
  ADMIN_API_KEY =
    process.env.ADMIN_API_KEY ?? DEFAULT_TEST_ADMIN_KEY;
  prisma = await createGuardedTestPrisma();

  await prisma.bus.upsert({
    where: { id: BUS_WITH_SEATS_ID },
    update: { operatorId: OPERATOR_MAIN_ID },
    create: {
      id: BUS_WITH_SEATS_ID,
      busNumber: "FIXTURE-TRIP-SEAT-120",
      operatorId: OPERATOR_MAIN_ID,
    },
  });

  const seat = await prisma.busSeat.upsert({
    where: {
      busId_layoutVersion_seatNumber: {
        busId: BUS_WITH_SEATS_ID,
        layoutVersion: 1,
        seatNumber: "T1",
      },
    },
    update: {},
    create: {
      busId: BUS_WITH_SEATS_ID,
      seatNumber: "T1",
      rowNumber: 1,
      columnNumber: 1,
      deck: 1,
    },
  });

  busSeatId = seat.id;
});

afterAll(async () => {
  try {
    const trips = await prisma.trip.findMany({
      where: {
        OR: [
          { id: { in: [...createdTripIds] } },
          {
            busId: { in: TEST_BUS_IDS },
            journeyDate: {
              gte: TEST_DATE_START,
              lt: TEST_DATE_END,
            },
          },
        ],
      },
      select: { id: true },
    });
    const tripIds = trips.map((trip) => trip.id);

    if (tripIds.length > 0) {
      await prisma.bookingSeat.deleteMany({
        where: { booking: { tripId: { in: tripIds } } },
      });
      await prisma.booking.deleteMany({
        where: { tripId: { in: tripIds } },
      });
      await prisma.tripSeat.deleteMany({
        where: { tripId: { in: tripIds } },
      });
      await prisma.trip.deleteMany({
        where: { id: { in: tripIds } },
      });
    }

    await prisma.busSeat.deleteMany({
      where: { busId: BUS_WITH_SEATS_ID },
    });
    await prisma.bus.deleteMany({
      where: { id: BUS_WITH_SEATS_ID },
    });
  } finally {
    await prisma.$disconnect();
  }
});

describe("Trip creation validation", () => {
  it("creates a valid trip and stores UTC-normalized timestamps", async () => {
    const result = await createTripApi(buildTrip());

    expect(result.response.status).toBe(201);
    expect(result.body.success).toBe(true);
    expect(result.body.message).toBe("Trip created successfully");

    const trip = result.body.data;

    expect(trip.busId).toBe(MAIN_BUS_ID);
    expect(trip.routeId).toBe(MAIN_ROUTE_ID);
    expect(trip.journeyDate).toBe("2033-01-10T00:00:00.000Z");
    expect(trip.departureTime).toBe("2033-01-10T01:00:00.000Z");
    expect(trip.arrivalTime).toBe("2033-01-10T03:00:00.000Z");
    expect(trip.status).toBe("SCHEDULED");
    expect(trip.bus.id).toBe(MAIN_BUS_ID);
    expect(trip.route.id).toBe(MAIN_ROUTE_ID);

    const stored = await prisma.trip.findUnique({
      where: { id: trip.id },
    });

    expect(stored).not.toBeNull();
    expect(stored.status).toBe("SCHEDULED");
  });

  it("requires the administrative key for trip creation", async () => {
    const missing = await createTripApi(
      buildTrip({
        departureTime: at("2033-01-10", 3),
        arrivalTime: at("2033-01-10", 5),
      }),
      { admin: false }
    );
    const wrong = await createTripApi(
      buildTrip({
        departureTime: at("2033-01-10", 3),
        arrivalTime: at("2033-01-10", 5),
      }),
      {
        admin: false,
        headers: { "x-admin-api-key": "wrong-key" },
      }
    );

    expect(missing.response.status).toBe(401);
    expect(missing.body.message).toBe(
      "Administrative authentication required"
    );
    expect(wrong.response.status).toBe(401);
    expect(wrong.body.message).toBe(
      "Administrative authentication required"
    );

    const count = await prisma.trip.count({
      where: {
        busId: MAIN_BUS_ID,
        departureTime: new Date(at("2033-01-10", 3)),
      },
    });

    expect(count).toBe(0);
  });

  it("rejects a missing bus and a missing route", async () => {
    const missingBus = await createTripApi(
      buildTrip({
        busId: 999999,
        departureTime: at("2033-01-10", 3),
        arrivalTime: at("2033-01-10", 5),
      })
    );
    const missingRoute = await createTripApi(
      buildTrip({
        routeId: 999999,
        departureTime: at("2033-01-10", 5),
        arrivalTime: at("2033-01-10", 7),
      })
    );

    expect(missingBus.response.status).toBe(404);
    expect(missingBus.body.message).toBe("Bus not found");
    expect(missingRoute.response.status).toBe(404);
    expect(missingRoute.body.message).toBe("Route not found");
  });

  it("rejects an inactive route and an operator mismatch", async () => {
    const inactiveRoute = await createTripApi(
      buildTrip({
        busId: INACTIVE_ROUTE_BUS_ID,
        routeId: INACTIVE_ROUTE_ID,
        departureTime: at("2033-01-10", 7),
        arrivalTime: at("2033-01-10", 9),
      })
    );
    const operatorMismatch = await createTripApi(
      buildTrip({
        busId: OTHER_OPERATOR_BUS_ID,
        routeId: MAIN_ROUTE_ID,
        departureTime: at("2033-01-10", 9),
        arrivalTime: at("2033-01-10", 11),
      })
    );

    expect(inactiveRoute.response.status).toBe(400);
    expect(inactiveRoute.body.message).toBe("Route is inactive");
    expect(operatorMismatch.response.status).toBe(400);
    expect(operatorMismatch.body.message).toBe(
      "Bus and route operators do not match"
    );
  });

  it("rejects invalid journey dates and invalid timestamps", async () => {
    const badFormat = await createTripApi(
      buildTrip({
        journeyDate: "10-01-2033",
        departureTime: at("2033-01-10", 11),
        arrivalTime: at("2033-01-10", 13),
      })
    );
    const impossibleDate = await createTripApi(
      buildTrip({
        journeyDate: "2033-02-30",
        departureTime: at("2033-01-10", 13),
        arrivalTime: at("2033-01-10", 15),
      })
    );
    const missingTimezone = await createTripApi(
      buildTrip({
        departureTime: "2033-01-10T15:00:00",
        arrivalTime: at("2033-01-10", 17),
      })
    );
    const reversed = await createTripApi(
      buildTrip({
        departureTime: at("2033-01-10", 10),
        arrivalTime: at("2033-01-10", 9),
      })
    );

    expect(badFormat.response.status).toBe(400);
    expect(badFormat.body.message).toBe(
      "journeyDate must use YYYY-MM-DD format"
    );
    expect(impossibleDate.response.status).toBe(400);
    expect(impossibleDate.body.message).toBe(
      "Invalid journey date"
    );
    expect(missingTimezone.response.status).toBe(400);
    expect(missingTimezone.body.message).toBe(
      "departureTime must be an ISO-8601 timestamp with an explicit timezone, e.g. +05:30"
    );
    expect(reversed.response.status).toBe(400);
    expect(reversed.body.message).toBe(
      "Arrival must be after departure"
    );
  });

  it("rejects a journey date that differs from the Kolkata departure date", async () => {
    const result = await createTripApi(
      buildTrip({
        journeyDate: "2033-01-10",
        departureTime: at("2033-01-11", 1),
        arrivalTime: at("2033-01-11", 3),
      })
    );

    expect(result.response.status).toBe(400);
    expect(result.body.message).toBe(
      "Journey date must match departure date in Asia/Kolkata"
    );
  });

  it("rejects non-positive and non-integer identifiers", async () => {
    const cases = [
      buildTrip({
        busId: "1e2",
        departureTime: at("2033-01-10", 15),
        arrivalTime: at("2033-01-10", 17),
      }),
      buildTrip({
        routeId: 0,
        departureTime: at("2033-01-10", 15),
        arrivalTime: at("2033-01-10", 17),
      }),
      buildTrip({
        busId: -1,
        departureTime: at("2033-01-10", 15),
        arrivalTime: at("2033-01-10", 17),
      }),
    ];

    for (const data of cases) {
      const result = await createTripApi(data);

      expect(result.response.status).toBe(400);
      expect(result.body.message).toBe(
        "All trip fields are required and IDs must be positive integers"
      );
    }
  });

  it("rejects an overlapping trip for the same bus", async () => {
    const date = "2033-01-11";
    const first = await createTripApi(
      buildTrip({
        journeyDate: date,
        departureTime: at(date, 1),
        arrivalTime: at(date, 3),
      })
    );
    const conflict = await createTripApi(
      buildTrip({
        journeyDate: date,
        departureTime: at(date, 2),
        arrivalTime: at(date, 4),
      })
    );

    expect(first.response.status).toBe(201);
    expect(conflict.response.status).toBe(409);
    expect(conflict.body.message).toBe(
      "Bus already has a conflicting trip"
    );
  });

  it("allows back-to-back trips at the exact boundary", async () => {
    const date = "2033-01-12";
    const first = await createTripApi(
      buildTrip({
        journeyDate: date,
        departureTime: at(date, 1),
        arrivalTime: at(date, 3),
      })
    );
    const second = await createTripApi(
      buildTrip({
        journeyDate: date,
        departureTime: at(date, 3),
        arrivalTime: at(date, 5),
      })
    );

    expect(first.response.status).toBe(201);
    expect(second.response.status).toBe(201);
  });

  it("serializes concurrent trip creation for the same bus", async () => {
    const date = "2033-01-13";
    const data = buildTrip({
      journeyDate: date,
      departureTime: at(date, 1),
      arrivalTime: at(date, 3),
    });
    const results = await Promise.all([
      createTripApi(data),
      createTripApi(data),
    ]);
    const statuses = results
      .map((result) => result.response.status)
      .sort((a, b) => a - b);

    expect(statuses).toEqual([201, 409]);

    const count = await prisma.trip.count({
      where: {
        busId: MAIN_BUS_ID,
        departureTime: new Date(at(date, 1)),
        arrivalTime: new Date(at(date, 3)),
      },
    });

    expect(count).toBe(1);
  });
});

describe("Trip listing", () => {
  const date = "2033-01-14";
  let scheduledId;
  let boardingId;
  let delayedId;

  beforeAll(async () => {
    const scheduled = await createTripApi(
      buildTrip({
        busId: ALT_BUS_ID,
        journeyDate: date,
        departureTime: at(date, 1),
        arrivalTime: at(date, 3),
      })
    );
    const boarding = await createTripApi(
      buildTrip({
        busId: ALT_BUS_ID,
        journeyDate: date,
        departureTime: at(date, 3),
        arrivalTime: at(date, 5),
      })
    );
    const delayed = await createTripApi(
      buildTrip({
        busId: ALT_BUS_ID,
        journeyDate: date,
        departureTime: at(date, 5),
        arrivalTime: at(date, 7),
      })
    );

    scheduledId = scheduled.body.data.id;
    boardingId = boarding.body.data.id;
    delayedId = delayed.body.data.id;

    await setTripStatus(boardingId, "BOARDING");
    await setTripStatus(delayedId, "DELAYED");
  });

  it("returns default pagination with stable ordering", async () => {
    const result = await api(
      `/api/trips?${queryString({
        busId: ALT_BUS_ID,
        journeyDate: date,
      })}`
    );

    expect(result.response.status).toBe(200);
    expect(result.body.success).toBe(true);
    expect(result.body.message).toBe("Trips fetched successfully");
    expect(result.body.pagination).toEqual({
      page: 1,
      limit: 20,
      total: 3,
      totalPages: 1,
    });
    expect(result.body.trips.map((trip) => trip.id)).toEqual([
      scheduledId,
      boardingId,
      delayedId,
    ]);
  });

  it("applies bus, route, operator, date and status filters", async () => {
    const base = await api(
      `/api/trips?${queryString({
        busId: ALT_BUS_ID,
        routeId: MAIN_ROUTE_ID,
        operatorId: OPERATOR_MAIN_ID,
        journeyDate: date,
        status: "SCHEDULED",
      })}`
    );

    expect(base.response.status).toBe(200);
    expect(base.body.pagination.total).toBe(1);
    expect(base.body.trips.map((trip) => trip.id)).toEqual([
      scheduledId,
    ]);

    const boarding = await api(
      `/api/trips?${queryString({
        busId: ALT_BUS_ID,
        journeyDate: date,
        status: "BOARDING",
      })}`
    );
    const delayed = await api(
      `/api/trips?${queryString({
        busId: ALT_BUS_ID,
        journeyDate: date,
        status: "DELAYED",
      })}`
    );
    const otherOperator = await api(
      `/api/trips?${queryString({
        busId: ALT_BUS_ID,
        operatorId: OPERATOR_OTHER_ID,
        journeyDate: date,
      })}`
    );

    expect(boarding.body.trips.map((trip) => trip.id)).toEqual([
      boardingId,
    ]);
    expect(delayed.body.trips.map((trip) => trip.id)).toEqual([
      delayedId,
    ]);
    expect(otherOperator.response.status).toBe(200);
    expect(otherOperator.body.pagination.total).toBe(0);
  });

  it("paginates with accurate totals and boundaries", async () => {
    const pageOne = await api(
      `/api/trips?${queryString({
        busId: ALT_BUS_ID,
        journeyDate: date,
        page: 1,
        limit: 2,
      })}`
    );
    const pageTwo = await api(
      `/api/trips?${queryString({
        busId: ALT_BUS_ID,
        journeyDate: date,
        page: 2,
        limit: 2,
      })}`
    );
    const pageThree = await api(
      `/api/trips?${queryString({
        busId: ALT_BUS_ID,
        journeyDate: date,
        page: 3,
        limit: 2,
      })}`
    );

    expect(pageOne.body.pagination).toEqual({
      page: 1,
      limit: 2,
      total: 3,
      totalPages: 2,
    });
    expect(pageOne.body.trips.map((trip) => trip.id)).toEqual([
      scheduledId,
      boardingId,
    ]);
    expect(pageTwo.body.trips.map((trip) => trip.id)).toEqual([
      delayedId,
    ]);
    expect(pageThree.response.status).toBe(200);
    expect(pageThree.body.trips).toEqual([]);
    expect(pageThree.body.pagination).toEqual({
      page: 3,
      limit: 2,
      total: 3,
      totalPages: 2,
    });
  });

  it("rejects invalid pagination parameters", async () => {
    const cases = [
      { page: 0 },
      { page: "1.5" },
      { page: "1e2" },
      { page: 100001 },
      { limit: 0 },
      { limit: 101 },
      { limit: "1.5" },
    ];

    for (const pagination of cases) {
      const result = await api(
        `/api/trips?${queryString({
          busId: ALT_BUS_ID,
          journeyDate: date,
          ...pagination,
        })}`
      );

      expect(result.response.status).toBe(400);
      expect(result.body.message).toBe(
        "Invalid pagination parameters"
      );
    }
  });

  it("returns 400 for invalid journey dates", async () => {
    const badDate = await api(
      `/api/trips?${queryString({
        busId: ALT_BUS_ID,
        journeyDate: "2033-02-30",
      })}`
    );
    const badFormat = await api(
      `/api/trips?${queryString({
        busId: ALT_BUS_ID,
        journeyDate: "14-01-2033",
      })}`
    );

    expect(badDate.response.status).toBe(400);
    expect(badDate.body.message).toBe("Invalid journey date");
    expect(badFormat.response.status).toBe(400);
    expect(badFormat.body.message).toBe(
      "journeyDate must use YYYY-MM-DD format"
    );
  });

  it("rejects invalid filter IDs and statuses", async () => {
    const cases = [
      {
        query: { busId: "abc" },
        message: "Invalid filter ID",
      },
      {
        query: { busId: "1e2" },
        message: "Invalid filter ID",
      },
      {
        query: { routeId: 0 },
        message: "Invalid filter ID",
      },
      {
        query: { operatorId: -1 },
        message: "Invalid filter ID",
      },
      {
        query: { status: "UNKNOWN" },
        message: "Invalid trip status",
      },
    ];

    for (const testCase of cases) {
      const result = await api(
        `/api/trips?${queryString({
          busId: ALT_BUS_ID,
          journeyDate: date,
          ...testCase.query,
        })}`
      );

      expect(result.response.status).toBe(400);
      expect(result.body.message).toBe(testCase.message);
    }

    const repeatedStatus = await api(
      `/api/trips?status=SCHEDULED&status=BOARDING`
    );

    expect(repeatedStatus.response.status).toBe(400);
    expect(repeatedStatus.body.message).toBe("Invalid trip status");
  });
});

describe("Trip details", () => {
  it("returns bus, route, operator and ordered route stops", async () => {
    const result = await api("/api/trips/940401");

    expect(result.response.status).toBe(200);
    expect(result.body.success).toBe(true);

    const trip = result.body.data;

    expect(trip.id).toBe(940401);
    expect(trip.bus.id).toBe(940101);
    expect(trip.route.id).toBe(MAIN_ROUTE_ID);
    expect(trip.route.operator.id).toBe(OPERATOR_MAIN_ID);
    expect(trip.route.stops.map((stop) => stop.sequence)).toEqual([
      1, 2, 3, 4, 5,
    ]);
    expect(trip.route.stops.map((stop) => stop.stop.id)).toEqual([
      940201, 940203, 940202, 940204, 940205,
    ]);
  });

  it("returns 404 for a missing trip and 400 for invalid IDs", async () => {
    const missing = await api("/api/trips/999999");
    const invalid = await api("/api/trips/not-a-number");
    const zero = await api("/api/trips/0");
    const scientific = await api("/api/trips/1e2");

    expect(missing.response.status).toBe(404);
    expect(missing.body.message).toBe("Trip not found");
    expect(invalid.response.status).toBe(400);
    expect(invalid.body.message).toBe("Invalid trip ID");
    expect(zero.response.status).toBe(400);
    expect(scientific.response.status).toBe(400);
  });
});

describe("Trip updates", () => {
  it("updates trip times while keeping the journey date consistent", async () => {
    const date = "2033-01-15";
    const created = await createTripApi(
      buildTrip({
        journeyDate: date,
        departureTime: at(date, 1),
        arrivalTime: at(date, 3),
      })
    );
    const tripId = created.body.data.id;
    const result = await api(`/api/trips/${tripId}`, {
      method: "PATCH",
      admin: true,
      body: {
        departureTime: at(date, 2),
        arrivalTime: at(date, 4),
      },
    });

    expect(result.response.status).toBe(200);
    expect(result.body.message).toBe("Trip updated successfully");
    expect(result.body.data.departureTime).toBe(at(date, 2));
    expect(result.body.data.arrivalTime).toBe(at(date, 4));

    const stored = await prisma.trip.findUnique({
      where: { id: tripId },
    });

    expect(stored.departureTime.toISOString()).toBe(at(date, 2));
    expect(stored.arrivalTime.toISOString()).toBe(at(date, 4));
  });

  it("reassigns bus and route when no inventory or bookings exist", async () => {
    const date = "2033-01-15";
    const created = await createTripApi(
      buildTrip({
        journeyDate: date,
        departureTime: at(date, 5),
        arrivalTime: at(date, 7),
      })
    );
    const tripId = created.body.data.id;
    const result = await api(`/api/trips/${tripId}`, {
      method: "PATCH",
      admin: true,
      body: {
        busId: ALT_BUS_ID,
        routeId: MAIN_ROUTE_ID,
      },
    });

    expect(result.response.status).toBe(200);
    expect(result.body.data.busId).toBe(ALT_BUS_ID);
    expect(result.body.data.routeId).toBe(MAIN_ROUTE_ID);
  });

  it("rejects invalid bus, route and operator reassignment", async () => {
    const date = "2033-01-15";
    const created = await createTripApi(
      buildTrip({
        journeyDate: date,
        departureTime: at(date, 7),
        arrivalTime: at(date, 9),
      })
    );
    const tripId = created.body.data.id;
    const missingBus = await api(`/api/trips/${tripId}`, {
      method: "PATCH",
      admin: true,
      body: { busId: 999999 },
    });
    const missingRoute = await api(`/api/trips/${tripId}`, {
      method: "PATCH",
      admin: true,
      body: { routeId: 999999 },
    });
    const operatorMismatch = await api(`/api/trips/${tripId}`, {
      method: "PATCH",
      admin: true,
      body: { busId: OTHER_OPERATOR_BUS_ID },
    });

    expect(missingBus.response.status).toBe(404);
    expect(missingBus.body.message).toBe("Bus not found");
    expect(missingRoute.response.status).toBe(404);
    expect(missingRoute.body.message).toBe("Route not found");
    expect(operatorMismatch.response.status).toBe(400);
    expect(operatorMismatch.body.message).toBe(
      "Bus and route operators do not match"
    );
  });

  it("rejects invalid update times and journey date mismatches", async () => {
    const date = "2033-01-15";
    const created = await createTripApi(
      buildTrip({
        journeyDate: date,
        departureTime: at(date, 9),
        arrivalTime: at(date, 11),
      })
    );
    const tripId = created.body.data.id;
    const reversed = await api(`/api/trips/${tripId}`, {
      method: "PATCH",
      admin: true,
      body: {
        departureTime: at(date, 10),
        arrivalTime: at(date, 9),
      },
    });
    const missingTimezone = await api(`/api/trips/${tripId}`, {
      method: "PATCH",
      admin: true,
      body: {
        departureTime: `${date}T10:00:00`,
        arrivalTime: at(date, 11),
      },
    });
    const dateMismatch = await api(`/api/trips/${tripId}`, {
      method: "PATCH",
      admin: true,
      body: { journeyDate: "2033-01-16" },
    });

    expect(reversed.response.status).toBe(400);
    expect(reversed.body.message).toBe(
      "Arrival must be after departure"
    );
    expect(missingTimezone.response.status).toBe(400);
    expect(missingTimezone.body.message).toBe(
      "departureTime must be an ISO-8601 timestamp with an explicit timezone, e.g. +05:30"
    );
    expect(dateMismatch.response.status).toBe(400);
    expect(dateMismatch.body.message).toBe(
      "Journey date must match departure date in Asia/Kolkata"
    );
  });

  it("rejects an update that conflicts with another trip", async () => {
    const date = "2033-01-16";
    const first = await createTripApi(
      buildTrip({
        journeyDate: date,
        departureTime: at(date, 1),
        arrivalTime: at(date, 3),
      })
    );
    const second = await createTripApi(
      buildTrip({
        busId: ALT_BUS_ID,
        journeyDate: date,
        departureTime: at(date, 5),
        arrivalTime: at(date, 7),
      })
    );
    const result = await api(
      `/api/trips/${second.body.data.id}`,
      {
        method: "PATCH",
        admin: true,
        body: {
          busId: MAIN_BUS_ID,
          departureTime: at(date, 2),
          arrivalTime: at(date, 4),
        },
      }
    );

    expect(first.response.status).toBe(201);
    expect(result.response.status).toBe(409);
    expect(result.body.message).toBe(
      "Bus already has a conflicting trip"
    );
  });

  it("excludes the current trip from its own conflict check", async () => {
    const date = "2033-01-16";
    const created = await createTripApi(
      buildTrip({
        journeyDate: date,
        departureTime: at(date, 9),
        arrivalTime: at(date, 11),
      })
    );
    const result = await api(
      `/api/trips/${created.body.data.id}`,
      {
        method: "PATCH",
        admin: true,
        body: {
          departureTime: at(date, 9),
          arrivalTime: at(date, 11),
        },
      }
    );

    expect(result.response.status).toBe(200);
  });

  it("returns 404 or 400 for missing and invalid trips and fields", async () => {
    const date = "2033-01-16";
    const missing = await api("/api/trips/999999", {
      method: "PATCH",
      admin: true,
      body: { journeyDate: date },
    });
    const invalidId = await api("/api/trips/not-a-number", {
      method: "PATCH",
      admin: true,
      body: { journeyDate: date },
    });
    const created = await createTripApi(
      buildTrip({
        journeyDate: date,
        departureTime: at(date, 13),
        arrivalTime: at(date, 15),
      })
    );
    const tripId = created.body.data.id;
    const empty = await api(`/api/trips/${tripId}`, {
      method: "PATCH",
      admin: true,
      body: {},
    });
    const unknown = await api(`/api/trips/${tripId}`, {
      method: "PATCH",
      admin: true,
      body: { status: "BOARDING" },
    });
    const invalidBus = await api(`/api/trips/${tripId}`, {
      method: "PATCH",
      admin: true,
      body: { busId: "1e2" },
    });

    expect(missing.response.status).toBe(404);
    expect(invalidId.response.status).toBe(400);
    expect(empty.response.status).toBe(400);
    expect(empty.body.message).toBe(
      "At least one valid field is required"
    );
    expect(unknown.response.status).toBe(400);
    expect(unknown.body.message).toBe(
      "Invalid field(s): status"
    );
    expect(invalidBus.response.status).toBe(400);
    expect(invalidBus.body.message).toBe("Invalid busId");
  });

  it("blocks updates for departed, completed and cancelled trips", async () => {
    const date = "2033-01-17";
    const trips = [
      await createDirectTrip({
        date,
        startHour: 1,
        endHour: 3,
        status: "DEPARTED",
      }),
      await createDirectTrip({
        date,
        startHour: 3,
        endHour: 5,
        status: "COMPLETED",
      }),
      await createDirectTrip({
        date,
        startHour: 5,
        endHour: 7,
        status: "CANCELLED",
      }),
    ];

    for (const trip of trips) {
      const result = await api(`/api/trips/${trip.id}`, {
        method: "PATCH",
        admin: true,
        body: { journeyDate: date },
      });

      expect(result.response.status).toBe(400);
      expect(result.body.message).toBe(
        "This trip cannot be updated"
      );
    }
  });

  it("blocks bus reassignment after seat inventory exists", async () => {
    const date = "2033-01-18";
    const created = await createTripApi(
      buildTrip({
        busId: BUS_WITH_SEATS_ID,
        journeyDate: date,
        departureTime: at(date, 1),
        arrivalTime: at(date, 3),
      })
    );
    const tripId = created.body.data.id;

    await prisma.tripSeat.create({
      data: {
        tripId,
        busSeatId,
      },
    });

    const result = await api(`/api/trips/${tripId}`, {
      method: "PATCH",
      admin: true,
      body: { busId: ALT_BUS_ID },
    });

    expect(result.response.status).toBe(409);
    expect(result.body.message).toBe(
      "Trip bus cannot be changed after seat inventory or bookings exist"
    );
  });

  it("blocks route reassignment after a booking exists", async () => {
    const date = "2033-01-18";
    const created = await createTripApi(
      buildTrip({
        busId: ALT_BUS_ID,
        journeyDate: date,
        departureTime: at(date, 5),
        arrivalTime: at(date, 7),
      })
    );
    const tripId = created.body.data.id;

    await prisma.booking.create({
      data: {
        bookingReference: "TEST-TRIP-ROUTE-GUARD",
        tripId,
        totalAmount: 100,
        status: "PENDING",
      },
    });

    const result = await api(`/api/trips/${tripId}`, {
      method: "PATCH",
      admin: true,
      body: { routeId: INACTIVE_ROUTE_ID },
    });

    expect(result.response.status).toBe(409);
    expect(result.body.message).toBe(
      "Trip route cannot be changed after bookings exist"
    );
  });

  it("serializes concurrent updates that target the same bus", async () => {
    const date = "2033-01-19";
    const first = await createTripApi(
      buildTrip({
        journeyDate: date,
        departureTime: at(date, 1),
        arrivalTime: at(date, 3),
      })
    );
    const second = await createTripApi(
      buildTrip({
        busId: ALT_BUS_ID,
        journeyDate: date,
        departureTime: at(date, 5),
        arrivalTime: at(date, 7),
      })
    );
    const update = {
      busId: BUS_WITH_SEATS_ID,
      departureTime: at(date, 1),
      arrivalTime: at(date, 3),
    };
    const results = await Promise.all([
      api(`/api/trips/${first.body.data.id}`, {
        method: "PATCH",
        admin: true,
        body: update,
      }),
      api(`/api/trips/${second.body.data.id}`, {
        method: "PATCH",
        admin: true,
        body: update,
      }),
    ]);
    const statuses = results
      .map((result) => result.response.status)
      .sort((a, b) => a - b);

    expect(statuses).toEqual([200, 409]);

    const count = await prisma.trip.count({
      where: {
        busId: BUS_WITH_SEATS_ID,
        journeyDate: new Date(`${date}T00:00:00.000Z`),
        departureTime: new Date(at(date, 1)),
        arrivalTime: new Date(at(date, 3)),
      },
    });

    expect(count).toBe(1);
  });
});

describe("Trip cancellation", () => {
  it("cancels a trip and returns the cancelled record", async () => {
    const date = "2033-01-20";
    const created = await createTripApi(
      buildTrip({
        journeyDate: date,
        departureTime: at(date, 1),
        arrivalTime: at(date, 3),
      })
    );
    const tripId = created.body.data.id;
    const result = await api(`/api/trips/${tripId}/cancel`, {
      method: "PATCH",
      admin: true,
    });

    expect(result.response.status).toBe(200);
    expect(result.body.message).toBe(
      "Trip cancelled successfully"
    );
    expect(result.body.data.status).toBe("CANCELLED");

    const stored = await prisma.trip.findUnique({
      where: { id: tripId },
    });

    expect(stored.status).toBe("CANCELLED");
  });

  it("handles repeated cancellation idempotently", async () => {
    const date = "2033-01-20";
    const created = await createTripApi(
      buildTrip({
        journeyDate: date,
        departureTime: at(date, 3),
        arrivalTime: at(date, 5),
      })
    );
    const tripId = created.body.data.id;

    await api(`/api/trips/${tripId}/cancel`, {
      method: "PATCH",
      admin: true,
    });
    const repeated = await api(`/api/trips/${tripId}/cancel`, {
      method: "PATCH",
      admin: true,
    });

    expect(repeated.response.status).toBe(200);
    expect(repeated.body.data.status).toBe("CANCELLED");
  });

  it("returns 404 for a missing trip and 400 for invalid IDs", async () => {
    const missing = await api("/api/trips/999999/cancel", {
      method: "PATCH",
      admin: true,
    });
    const invalid = await api("/api/trips/not-a-number/cancel", {
      method: "PATCH",
      admin: true,
    });

    expect(missing.response.status).toBe(404);
    expect(missing.body.message).toBe("Trip not found");
    expect(invalid.response.status).toBe(400);
    expect(invalid.body.message).toBe("Invalid trip ID");
  });

  it("blocks cancellation of departed and completed trips", async () => {
    const date = "2033-01-20";
    const departed = await createDirectTrip({
      date,
      startHour: 5,
      endHour: 7,
      status: "DEPARTED",
    });
    const completed = await createDirectTrip({
      date,
      startHour: 7,
      endHour: 9,
      status: "COMPLETED",
    });

    for (const trip of [departed, completed]) {
      const result = await api(`/api/trips/${trip.id}/cancel`, {
        method: "PATCH",
        admin: true,
      });

      expect(result.response.status).toBe(400);
      expect(result.body.message).toBe(
        "Departed or completed trip cannot be cancelled"
      );
    }
  });

  it("stops blocking new schedules after cancellation", async () => {
    const date = "2033-01-20";
    const original = await createTripApi(
      buildTrip({
        journeyDate: date,
        departureTime: at(date, 9),
        arrivalTime: at(date, 11),
      })
    );

    await api(`/api/trips/${original.body.data.id}/cancel`, {
      method: "PATCH",
      admin: true,
    });

    const replacement = await createTripApi(
      buildTrip({
        journeyDate: date,
        departureTime: at(date, 10),
        arrivalTime: at(date, 12),
      })
    );

    expect(replacement.response.status).toBe(201);
  });

  it("requires the administrative key for cancellation", async () => {
    const date = "2033-01-20";
    const created = await createTripApi(
      buildTrip({
        journeyDate: date,
        departureTime: at(date, 13),
        arrivalTime: at(date, 15),
      })
    );
    const tripId = created.body.data.id;
    const result = await api(`/api/trips/${tripId}/cancel`, {
      method: "PATCH",
      admin: false,
    });

    expect(result.response.status).toBe(401);
    expect(result.body.message).toBe(
      "Administrative authentication required"
    );

    const stored = await prisma.trip.findUnique({
      where: { id: tripId },
    });

    expect(stored.status).toBe("SCHEDULED");
  });
});
