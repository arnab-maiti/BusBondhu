import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  inject,
} from "vitest";
import dotenv from "dotenv";
import { OPERATOR_MAIN_ID } from "./support/fixtures.js";
import { assertTestDatabaseIdentity } from "./support/database-safety.js";
import { createGuardedTestPrisma } from "./support/test-prisma.js";

dotenv.config({ quiet: true });

// These IDs must stay distinct from seats.test.js fixtures (940109, 940410,
// 940411): Vitest runs the two suites in parallel against the same test DB.
const BOOKING_BUS_ID = 940113;
const BOOKING_BUS_NUMBER = "FIXTURE-BOOKING-009";
const BOOKING_TRIP_ID = 940412;
const OTHER_TRIP_ID = 940413;
const BOOKING_TRIP_DATE = "2030-01-15";
const OTHER_TRIP_DATE = "2030-01-16";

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
    seatNumber: "A3",
    rowNumber: 1,
    columnNumber: 3,
    deck: 1,
    seatType: "LADIES",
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
    seatType: "SEMI_SLEEPER",
  },
  {
    seatNumber: "C1",
    rowNumber: 3,
    columnNumber: 1,
    deck: 1,
    seatType: "ACCESSIBLE",
  },
  {
    seatNumber: "C2",
    rowNumber: 3,
    columnNumber: 2,
    deck: 1,
    seatType: "SEATER",
  },
  {
    seatNumber: "C3",
    rowNumber: 3,
    columnNumber: 3,
    deck: 1,
    seatType: "SEATER",
  },
  {
    seatNumber: "D1",
    rowNumber: 4,
    columnNumber: 1,
    deck: 1,
    seatType: "SLEEPER",
  },
  {
    seatNumber: "D2",
    rowNumber: 4,
    columnNumber: 2,
    deck: 1,
    seatType: "SLEEPER",
  },
  {
    seatNumber: "D3",
    rowNumber: 4,
    columnNumber: 3,
    deck: 1,
    seatType: "SLEEPER",
  },
];

const ALL_MAIN_SEAT_NUMBERS = SEAT_DEFINITIONS.map(
  (seat) => seat.seatNumber
);

let BASE_URL;
let prisma;
let servicePrisma;
let expirePendingBookings;
let confirmBooking;
let setSeatEventsIo;
let emitSeatAvailabilityUpdates;
let accessToken;
let bookingPassengerId;
let otherAccessToken;
let otherPassengerId;
let adminApiKey;
let mainSeatsByNumber = new Map();
let otherTripSeatIds = [];

const BOOKING_EMAIL = "phase5-booking@busbondhu.test";
const BOOKING_PHONE = "+919400005005";
const OTHER_EMAIL = "phase5-other@busbondhu.test";
const OTHER_PHONE = "+919400005006";

async function api(path, options = {}) {
  const headers = { ...(options.headers ?? {}) };

  if (accessToken && !headers.Authorization) {
    headers.Authorization = `Bearer ${accessToken}`;
  }

  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  const response = await fetch(`${BASE_URL}${path}`, {
    ...options,
    headers,
  });

  const body = await response.json();

  return { response, body };
}

function seatId(number) {
  return mainSeatsByNumber.get(number).tripSeatId;
}

function createBookingRequest(seatIds) {
  return api(`/api/trips/${BOOKING_TRIP_ID}/bookings`, {
    method: "POST",
    body: JSON.stringify({ seatIds }),
  });
}

function createBookingForTrip(tripId, seatIds, token) {
  return api(`/api/trips/${tripId}/bookings`, {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: JSON.stringify({ seatIds }),
  });
}

async function cleanupBookingFixtures() {
  await assertTestDatabaseIdentity(prisma);

  await prisma.booking.deleteMany({
    where: {
      tripId: { in: [BOOKING_TRIP_ID, OTHER_TRIP_ID] },
    },
  });
  await prisma.tripSeat.deleteMany({
    where: {
      tripId: { in: [BOOKING_TRIP_ID, OTHER_TRIP_ID] },
    },
  });
  await prisma.trip.deleteMany({
    where: {
      id: { in: [BOOKING_TRIP_ID, OTHER_TRIP_ID] },
    },
  });
  await prisma.busSeat.deleteMany({
    where: { busId: BOOKING_BUS_ID },
  });
  await prisma.bus.deleteMany({
    where: { id: BOOKING_BUS_ID },
  });
}

async function resetBookingState() {
  await assertTestDatabaseIdentity(prisma);

  await prisma.booking.deleteMany({
    where: {
      tripId: { in: [BOOKING_TRIP_ID, OTHER_TRIP_ID] },
    },
  });
  await prisma.tripSeat.updateMany({
    where: {
      tripId: { in: [BOOKING_TRIP_ID, OTHER_TRIP_ID] },
    },
    data: { status: "AVAILABLE" },
  });
  await prisma.trip.updateMany({
    where: {
      id: { in: [BOOKING_TRIP_ID, OTHER_TRIP_ID] },
    },
    data: { status: "SCHEDULED" },
  });
  await prisma.busSeat.updateMany({
    where: { busId: BOOKING_BUS_ID },
    data: { isActive: true },
  });
}

beforeAll(async () => {
  BASE_URL = inject("apiBaseUrl");
  prisma = await createGuardedTestPrisma();
  await assertTestDatabaseIdentity(prisma);

  const databaseModule = await import("../src/config/database.js");
  servicePrisma = databaseModule.prisma;

  const bookingService = await import(
    "../src/services/booking.service.js"
  );
  expirePendingBookings = bookingService.expirePendingBookings;
  confirmBooking = bookingService.confirmBooking;

  const seatEvents = await import("../src/sockets/seatEvents.js");
  setSeatEventsIo = seatEvents.setSeatEventsIo;
  emitSeatAvailabilityUpdates =
    seatEvents.emitSeatAvailabilityUpdates;

  const { getAdminConfig } = await import(
    "../src/utils/adminConfig.js"
  );
  adminApiKey = getAdminConfig().apiKey;

  await cleanupBookingFixtures();

  await prisma.passenger.deleteMany({
    where: { email: { in: [BOOKING_EMAIL, OTHER_EMAIL] } },
  });

  const registration = await api("/api/auth/register", {
    method: "POST",
    body: JSON.stringify({
      fullName: "Phase Five Booking",
      email: BOOKING_EMAIL,
      phone: BOOKING_PHONE,
      password: "StrongPassword123!",
    }),
  });

  if (registration.response.status !== 201) {
    throw new Error("Could not create the Phase 5 test passenger");
  }

  accessToken = registration.body.data.accessToken;
  bookingPassengerId = registration.body.data.passenger.id;

  const otherRegistration = await api("/api/auth/register", {
    method: "POST",
    body: JSON.stringify({
      fullName: "Phase Five Other",
      email: OTHER_EMAIL,
      phone: OTHER_PHONE,
      password: "StrongPassword123!",
    }),
  });

  if (otherRegistration.response.status !== 201) {
    throw new Error("Could not create the Phase 5 other passenger");
  }

  otherAccessToken = otherRegistration.body.data.accessToken;
  otherPassengerId = otherRegistration.body.data.passenger.id;

  await prisma.bus.create({
    data: {
      id: BOOKING_BUS_ID,
      busNumber: BOOKING_BUS_NUMBER,
      operatorId: OPERATOR_MAIN_ID,
    },
  });

  const busSeats = await prisma.busSeat.createManyAndReturn({
    data: SEAT_DEFINITIONS.map((seat) => ({
      busId: BOOKING_BUS_ID,
      ...seat,
    })),
  });

  const [bookingTrip, otherTrip] = await Promise.all([
    prisma.trip.create({
      data: {
        id: BOOKING_TRIP_ID,
        busId: BOOKING_BUS_ID,
        routeId: 940301,
        journeyDate: new Date(`${BOOKING_TRIP_DATE}T00:00:00.000Z`),
        departureTime: new Date(
          `${BOOKING_TRIP_DATE}T03:30:00.000Z`
        ),
        arrivalTime: new Date(
          `${BOOKING_TRIP_DATE}T07:30:00.000Z`
        ),
      },
      select: { id: true },
    }),
    prisma.trip.create({
      data: {
        id: OTHER_TRIP_ID,
        busId: BOOKING_BUS_ID,
        routeId: 940301,
        journeyDate: new Date(`${OTHER_TRIP_DATE}T00:00:00.000Z`),
        departureTime: new Date(
          `${OTHER_TRIP_DATE}T09:30:00.000Z`
        ),
        arrivalTime: new Date(
          `${OTHER_TRIP_DATE}T13:30:00.000Z`
        ),
      },
      select: { id: true },
    }),
  ]);

  const mainTripSeats = await prisma.tripSeat.createManyAndReturn({
    data: busSeats.map((seat) => ({
      tripId: bookingTrip.id,
      busSeatId: seat.id,
    })),
  });

  const busSeatsById = new Map(
    busSeats.map((seat) => [seat.id, seat])
  );

  mainSeatsByNumber = new Map(
    mainTripSeats.map((tripSeat) => {
      const busSeat = busSeatsById.get(tripSeat.busSeatId);

      return [
        busSeat.seatNumber,
        {
          busSeatId: busSeat.id,
          tripSeatId: tripSeat.id,
        },
      ];
    })
  );

  const otherTripSeats = await prisma.tripSeat.createManyAndReturn({
    data: busSeats.slice(0, 2).map((seat) => ({
      tripId: otherTrip.id,
      busSeatId: seat.id,
    })),
  });

  otherTripSeatIds = otherTripSeats.map((seat) => seat.id);
});

beforeEach(async () => {
  await resetBookingState();
});

afterAll(async () => {
  if (prisma) {
    await cleanupBookingFixtures();
    await prisma.passenger.deleteMany({
      where: { email: { in: [BOOKING_EMAIL, OTHER_EMAIL] } },
    });
  }

  await servicePrisma?.$disconnect().catch(() => {});
  await prisma?.$disconnect();
});

describe("Phase 5 booking and seat locking", () => {
  it("creates a pending booking and locks available seats", async () => {
    const selectedSeatIds = [seatId("A1"), seatId("A2")];

    const { response, body } = await createBookingRequest(
      selectedSeatIds
    );

    expect(response.status).toBe(201);
    expect(body.success).toBe(true);
    expect(body.data).toMatchObject({
      tripId: BOOKING_TRIP_ID,
      passengerId: bookingPassengerId,
      status: "PENDING",
      currency: "INR",
    });
    expect(body.data.bookingReference).toMatch(
      /^BB-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}$/
    );
    expect(body.data.seats).toHaveLength(2);
    expect(
      body.data.seats.map((seat) => seat.seatNumber)
    ).toEqual(["A1", "A2"]);

    const expectedTotal = body.data.seats
      .reduce((sum, seat) => sum + Number(seat.seatPrice), 0)
      .toFixed(2);

    expect(body.data.totalAmount).toBe(expectedTotal);
    expect(new Date(body.data.expiresAt).getTime()).toBeGreaterThan(
      Date.now()
    );

    const stored = await prisma.booking.findUnique({
      where: { id: body.data.id },
      include: { seats: true },
    });

    expect(stored.status).toBe("PENDING");
    expect(stored.seats).toHaveLength(2);
    expect(stored.seats.every((seat) => seat.isActive)).toBe(true);

    const storedSeats = await prisma.tripSeat.findMany({
      where: { id: { in: selectedSeatIds } },
    });

    expect(
      storedSeats.every((seat) => seat.status === "LOCKED")
    ).toBe(true);
  });

  it("rejects a booking when a selected seat is unavailable", async () => {
    const first = await createBookingRequest([seatId("A1")]);

    expect(first.response.status).toBe(201);

    const second = await createBookingRequest([seatId("A1")]);

    expect(second.response.status).toBe(409);
    expect(second.body.success).toBe(false);
    expect(second.body.message).toContain("is not available");

    const bookingCount = await prisma.booking.count({
      where: { tripId: BOOKING_TRIP_ID },
    });

    expect(bookingCount).toBe(1);
  });

  it("rejects empty, invalid and duplicate seat selections", async () => {
    const empty = await createBookingRequest([]);

    expect(empty.response.status).toBe(400);
    expect(empty.body.message).toBe(
      "seatIds must be a non-empty array"
    );

    const duplicate = await createBookingRequest([
      seatId("A1"),
      seatId("A1"),
    ]);

    expect(duplicate.response.status).toBe(400);
    expect(duplicate.body.message).toBe(
      "Duplicate seat IDs are not allowed"
    );

    const mixedDuplicate = await createBookingRequest([
      seatId("A1"),
      String(seatId("A1")),
    ]);

    expect(mixedDuplicate.response.status).toBe(400);

    const invalid = await createBookingRequest(["not-a-seat"]);

    expect(invalid.response.status).toBe(400);
    expect(invalid.body.message).toBe("Invalid seat ID");

    const invalidTrip = await api(
      "/api/trips/not-a-number/bookings",
      {
        method: "POST",
        body: JSON.stringify({ seatIds: [seatId("A1")] }),
      }
    );

    expect(invalidTrip.response.status).toBe(400);
    expect(invalidTrip.body.message).toBe("Invalid trip ID");

    const bookingCount = await prisma.booking.count({
      where: { tripId: BOOKING_TRIP_ID },
    });

    expect(bookingCount).toBe(0);
  });

  it("rejects seats from another trip and inactive physical seats", async () => {
    const otherTripSeat = await createBookingRequest([
      otherTripSeatIds[0],
    ]);

    expect(otherTripSeat.response.status).toBe(404);
    expect(otherTripSeat.body.message).toBe(
      "Seat not found for this trip"
    );

    const missingSeat = await createBookingRequest([99999999]);

    expect(missingSeat.response.status).toBe(404);

    const inactiveBusSeatId = mainSeatsByNumber.get("C1").busSeatId;

    await prisma.busSeat.update({
      where: { id: inactiveBusSeatId },
      data: { isActive: false },
    });

    const inactive = await createBookingRequest([seatId("C1")]);

    expect(inactive.response.status).toBe(409);
    expect(inactive.body.message).toBe("Seat C1 is not active");

    const bookingCount = await prisma.booking.count({
      where: { tripId: BOOKING_TRIP_ID },
    });

    expect(bookingCount).toBe(0);
  });

  it("keeps multi-seat booking atomic when one seat is unavailable", async () => {
    await prisma.tripSeat.update({
      where: { id: seatId("B2") },
      data: { status: "BLOCKED" },
    });

    const { response, body } = await createBookingRequest([
      seatId("A3"),
      seatId("B2"),
    ]);

    expect(response.status).toBe(409);
    expect(body.message).toContain("is not available");

    const untouched = await prisma.tripSeat.findUnique({
      where: { id: seatId("A3") },
      select: { status: true },
    });

    expect(untouched.status).toBe("AVAILABLE");

    const bookingCount = await prisma.booking.count({
      where: { tripId: BOOKING_TRIP_ID },
    });

    expect(bookingCount).toBe(0);
  });

  it("prevents concurrent bookings from locking the same seat", async () => {
    const selectedSeatIds = [seatId("B1")];

    const [first, second] = await Promise.all([
      createBookingRequest(selectedSeatIds),
      createBookingRequest(selectedSeatIds),
    ]);

    const statuses = [first.response.status, second.response.status].sort(
      (a, b) => a - b
    );

    expect(statuses).toEqual([201, 409]);

    const bookings = await prisma.booking.findMany({
      where: { tripId: BOOKING_TRIP_ID },
      include: { seats: true },
    });

    expect(bookings).toHaveLength(1);
    expect(bookings[0].seats).toHaveLength(1);
    expect(bookings[0].seats[0].isActive).toBe(true);

    const seat = await prisma.tripSeat.findUnique({
      where: { id: seatId("B1") },
      select: { status: true },
    });

    expect(seat.status).toBe("LOCKED");
  });

  it("expires a pending booking and releases its seats idempotently", async () => {
    const { body } = await createBookingRequest([
      seatId("A1"),
      seatId("A2"),
    ]);

    await prisma.booking.update({
      where: { id: body.data.id },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });

    const summary = await expirePendingBookings();

    expect(summary.expired).toBeGreaterThanOrEqual(1);

    const expired = await prisma.booking.findUnique({
      where: { id: body.data.id },
      include: { seats: true },
    });

    expect(expired.status).toBe("EXPIRED");
    expect(expired.seats.every((seat) => !seat.isActive)).toBe(true);

    const seats = await prisma.tripSeat.findMany({
      where: { id: { in: [seatId("A1"), seatId("A2")] } },
    });

    expect(seats.every((seat) => seat.status === "AVAILABLE")).toBe(
      true
    );

    const secondSummary = await expirePendingBookings();

    expect(secondSummary.expired).toBe(0);
    expect(secondSummary.failed).toBe(0);
  });

  it("does not release seats belonging to another booking", async () => {
    const expiredBooking = await createBookingRequest([seatId("A1")]);
    const activeBooking = await createBookingRequest([seatId("A2")]);

    await prisma.booking.update({
      where: { id: expiredBooking.body.data.id },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });

    await expirePendingBookings();

    const expired = await prisma.booking.findUnique({
      where: { id: expiredBooking.body.data.id },
      select: { status: true },
    });
    const pending = await prisma.booking.findUnique({
      where: { id: activeBooking.body.data.id },
      include: { seats: true },
    });

    expect(expired.status).toBe("EXPIRED");
    expect(pending.status).toBe("PENDING");

    const releasedSeat = await prisma.tripSeat.findUnique({
      where: { id: seatId("A1") },
      select: { status: true },
    });
    const heldSeat = await prisma.tripSeat.findUnique({
      where: { id: seatId("A2") },
      select: { status: true },
    });

    expect(releasedSeat.status).toBe("AVAILABLE");
    expect(heldSeat.status).toBe("LOCKED");
    expect(pending.seats[0].isActive).toBe(true);
  });

  it("supports owner lookup by id/reference and blocks public confirmation", async () => {
    const created = await createBookingRequest([
      seatId("A1"),
      seatId("A3"),
    ]);

    const byId = await api(
      `/api/bookings/${created.body.data.id}`
    );

    expect(byId.response.status).toBe(200);
    expect(byId.body.data.bookingReference).toBe(
      created.body.data.bookingReference
    );
    expect(byId.body.data.passengerId).toBe(bookingPassengerId);

    const byReference = await api(
      `/api/bookings/reference/${created.body.data.bookingReference}`
    );

    expect(byReference.response.status).toBe(200);
    expect(byReference.body.data.id).toBe(created.body.data.id);

    const confirm = await api(
      `/api/bookings/${created.body.data.id}/confirm`,
      { method: "POST" }
    );

    expect(confirm.response.status).toBe(403);
    expect(confirm.body.message).toContain("payment verification");

    const unchanged = await prisma.booking.findUnique({
      where: { id: created.body.data.id },
      include: { seats: true },
    });

    expect(unchanged.status).toBe("PENDING");
    expect(unchanged.confirmedAt).toBeNull();
    expect(unchanged.seats.every((seat) => seat.isActive)).toBe(true);

    const seats = await prisma.tripSeat.findMany({
      where: { id: { in: [seatId("A1"), seatId("A3")] } },
    });

    expect(seats.every((seat) => seat.status === "LOCKED")).toBe(
      true
    );
  });

  it("rejects trusted confirmation after expiry and persists the expiry", async () => {
    const created = await createBookingRequest([seatId("A1")]);

    await prisma.booking.update({
      where: { id: created.body.data.id },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });

    await expect(
      confirmBooking(created.body.data.id)
    ).rejects.toMatchObject({
      statusCode: 409,
      message: "Booking has expired",
    });

    const stored = await prisma.booking.findUnique({
      where: { id: created.body.data.id },
      include: { seats: true },
    });

    expect(stored.status).toBe("EXPIRED");
    expect(stored.seats[0].isActive).toBe(false);

    const seat = await prisma.tripSeat.findUnique({
      where: { id: seatId("A1") },
      select: { status: true },
    });

    expect(seat.status).toBe("AVAILABLE");
  });

  it("cancels a pending booking and releases its seats", async () => {
    const created = await createBookingRequest([
      seatId("A2"),
      seatId("B1"),
    ]);

    const cancel = await api(
      `/api/bookings/${created.body.data.id}/cancel`,
      { method: "POST" }
    );

    expect(cancel.response.status).toBe(200);
    expect(cancel.body.data.status).toBe("CANCELLED");
    expect(cancel.body.data.cancelledAt).not.toBeNull();
    expect(
      cancel.body.data.seats.every((seat) => !seat.isActive)
    ).toBe(true);
    expect(cancel.body.data.totalAmount).toBe(
      created.body.data.totalAmount
    );

    const seats = await prisma.tripSeat.findMany({
      where: { id: { in: [seatId("A2"), seatId("B1")] } },
    });

    expect(seats.every((seat) => seat.status === "AVAILABLE")).toBe(
      true
    );
  });

  it("handles duplicate trusted confirmation and cancellation safely", async () => {
    const confirmed = await createBookingRequest([seatId("A1")]);

    const firstConfirm = await confirmBooking(
      confirmed.body.data.id
    );

    expect(firstConfirm.status).toBe("CONFIRMED");
    expect(firstConfirm.confirmedAt).not.toBeNull();

    await expect(
      confirmBooking(confirmed.body.data.id)
    ).rejects.toMatchObject({
      statusCode: 409,
      message: "Booking is already confirmed",
    });

    const stillBooked = await prisma.tripSeat.findUnique({
      where: { id: seatId("A1") },
      select: { status: true },
    });

    expect(stillBooked.status).toBe("BOOKED");

    const cancelled = await createBookingRequest([seatId("B1")]);

    const firstCancel = await api(
      `/api/bookings/${cancelled.body.data.id}/cancel`,
      { method: "POST" }
    );
    const secondCancel = await api(
      `/api/bookings/${cancelled.body.data.id}/cancel`,
      { method: "POST" }
    );

    expect(firstCancel.response.status).toBe(200);
    expect(secondCancel.response.status).toBe(200);
    expect(secondCancel.body.data.status).toBe("CANCELLED");

    const activeAssignments = await prisma.bookingSeat.count({
      where: {
        bookingId: cancelled.body.data.id,
        isActive: true,
      },
    });

    expect(activeAssignments).toBe(0);
  });

  it("cancels a confirmed booking within the configured policy and releases seats", async () => {
    const created = await createBookingRequest([seatId("C1")]);

    const confirm = await confirmBooking(created.body.data.id);

    expect(confirm.status).toBe("CONFIRMED");

    const cancel = await api(
      `/api/bookings/${created.body.data.id}/cancel`,
      { method: "POST" }
    );

    expect(cancel.response.status).toBe(200);
    expect(cancel.body.data.status).toBe("CANCELLED");
    expect(cancel.body.data.confirmedAt).not.toBeNull();
    expect(cancel.body.data.cancelledAt).not.toBeNull();

    const seat = await prisma.tripSeat.findUnique({
      where: { id: seatId("C1") },
      select: { status: true },
    });

    expect(seat.status).toBe("AVAILABLE");
  });

  it("accepts ten seats and rejects more than the per-booking limit", async () => {
    const tenSeats = ALL_MAIN_SEAT_NUMBERS.slice(0, 10).map(seatId);

    const accepted = await createBookingRequest(tenSeats);

    expect(accepted.response.status).toBe(201);
    expect(accepted.body.data.seats).toHaveLength(10);

    const elevenSeats = ALL_MAIN_SEAT_NUMBERS.map(seatId);
    const rejected = await createBookingRequest(elevenSeats);

    expect(rejected.response.status).toBe(400);
    expect(rejected.body.message).toBe(
      "A booking can contain at most 10 seats"
    );

    const bookingCount = await prisma.booking.count({
      where: { tripId: BOOKING_TRIP_ID },
    });

    expect(bookingCount).toBe(1);
  });

  it("serializes concurrent bookings that overlap on one seat", async () => {
    const [first, second] = await Promise.all([
      createBookingRequest([seatId("A1"), seatId("A2")]),
      createBookingRequest([seatId("A2"), seatId("A3")]),
    ]);

    const statuses = [first.response.status, second.response.status].sort(
      (a, b) => a - b
    );

    expect(statuses).toEqual([201, 409]);

    const overlapAssignments = await prisma.bookingSeat.count({
      where: {
        tripSeatId: seatId("A2"),
        isActive: true,
      },
    });

    expect(overlapAssignments).toBe(1);

    const allAssignments = await prisma.bookingSeat.findMany({
      where: { tripSeatId: seatId("A2") },
      select: { isActive: true },
    });

    expect(allAssignments.some((row) => row.isActive)).toBe(true);
  });

  it("supports the canonical POST /api/bookings alias", async () => {
    const alias = await api("/api/bookings", {
      method: "POST",
      body: JSON.stringify({
        tripId: BOOKING_TRIP_ID,
        seatIds: [seatId("A1")],
      }),
    });

    expect(alias.response.status).toBe(201);
    expect(alias.body.data.tripId).toBe(BOOKING_TRIP_ID);
    expect(alias.body.data.status).toBe("PENDING");

    const missingTrip = await api("/api/bookings", {
      method: "POST",
      body: JSON.stringify({ seatIds: [seatId("A2")] }),
    });

    expect(missingTrip.response.status).toBe(400);
    expect(missingTrip.body.message).toBe("Invalid trip ID");

    const invalidTrip = await api("/api/bookings", {
      method: "POST",
      body: JSON.stringify({
        tripId: "not-a-number",
        seatIds: [seatId("A2")],
      }),
    });

    expect(invalidTrip.response.status).toBe(400);
  });

  it("expires a stale pending booking on the read path", async () => {
    const created = await createBookingRequest([seatId("A1")]);

    await prisma.booking.update({
      where: { id: created.body.data.id },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });

    const read = await api(`/api/bookings/${created.body.data.id}`);

    expect(read.response.status).toBe(200);
    expect(read.body.data.status).toBe("EXPIRED");
    expect(read.body.data.seats[0].isActive).toBe(false);

    const seat = await prisma.tripSeat.findUnique({
      where: { id: seatId("A1") },
      select: { status: true },
    });

    expect(seat.status).toBe("AVAILABLE");

    const detail = await prisma.booking.findUnique({
      where: { id: created.body.data.id },
      include: { statusAudits: true },
    });

    expect(detail.status).toBe("EXPIRED");
    expect(
      detail.statusAudits.some(
        (audit) =>
          audit.previousStatus === "PENDING" &&
          audit.newStatus === "EXPIRED" &&
          audit.actor === "system:expiration"
      )
    ).toBe(true);
  });

  it("filters passenger history by journey date", async () => {
    const mainBooking = await createBookingRequest([seatId("A1")]);
    const otherBooking = await createBookingForTrip(
      OTHER_TRIP_ID,
      [otherTripSeatIds[0]]
    );

    expect(mainBooking.response.status).toBe(201);
    expect(otherBooking.response.status).toBe(201);
    expect(otherBooking.body.data.tripId).toBe(OTHER_TRIP_ID);

    const filtered = await api(
      `/api/passengers/me/bookings?journeyDate=${BOOKING_TRIP_DATE}&limit=50`
    );

    expect(filtered.response.status).toBe(200);

    const returnedIds = filtered.body.data.bookings.map(
      (booking) => booking.id
    );

    expect(returnedIds).toContain(mainBooking.body.data.id);
    expect(returnedIds).not.toContain(otherBooking.body.data.id);
    expect(
      filtered.body.data.bookings.every(
        (booking) => booking.tripId === BOOKING_TRIP_ID
      )
    ).toBe(true);

    const invalid = await api(
      "/api/passengers/me/bookings?journeyDate=2030-13-45"
    );

    expect(invalid.response.status).toBe(400);
    expect(invalid.body.message).toBe(
      "journeyDate must be a valid YYYY-MM-DD date"
    );
  });

  it("hides another passenger's booking and exposes the admin audit trail", async () => {
    const created = await createBookingRequest([seatId("A1")]);

    const idor = await api(`/api/bookings/${created.body.data.id}`, {
      headers: { Authorization: `Bearer ${otherAccessToken}` },
    });

    expect(idor.response.status).toBe(404);
    expect(idor.body.message).toBe("Booking not found");

    const referenceIdor = await api(
      `/api/bookings/reference/${created.body.data.bookingReference}`,
      {
        headers: { Authorization: `Bearer ${otherAccessToken}` },
      }
    );

    expect(referenceIdor.response.status).toBe(404);

    const unauthenticatedAdmin = await api(
      `/api/bookings/admin/${created.body.data.id}`
    );

    expect(unauthenticatedAdmin.response.status).toBe(401);

    await confirmBooking(created.body.data.id, {
      passengerId: bookingPassengerId,
    });

    const cancel = await api(
      `/api/bookings/${created.body.data.id}/cancel`,
      { method: "POST" }
    );

    expect(cancel.response.status).toBe(200);

    const adminRead = await api(
      `/api/bookings/admin/${created.body.data.id}`,
      { headers: { "x-admin-api-key": adminApiKey } }
    );

    expect(adminRead.response.status).toBe(200);
    expect(adminRead.body.data.status).toBe("CANCELLED");
    expect(adminRead.body.data.passengerId).toBe(bookingPassengerId);

    const audits = adminRead.body.data.statusAudits;

    expect(audits.map((audit) => audit.newStatus)).toEqual([
      "PENDING",
      "CONFIRMED",
      "CANCELLED",
    ]);
    expect(
      audits.map((audit) => audit.previousStatus)
    ).toEqual([null, "PENDING", "CONFIRMED"]);
    expect(audits[0].actor).toBe(
      `passenger:${bookingPassengerId}`
    );
    expect(audits[1].actor).toBe(
      `passenger:${bookingPassengerId}`
    );
    expect(audits[2].actor).toBe(
      `passenger:${bookingPassengerId}`
    );
  });

  it("books a DELAYED trip while keeping terminal trips closed", async () => {
    await prisma.trip.update({
      where: { id: BOOKING_TRIP_ID },
      data: { status: "DELAYED" },
    });

    const delayed = await createBookingRequest([seatId("A1")]);

    expect(delayed.response.status).toBe(201);
    expect(delayed.body.data.status).toBe("PENDING");

    await prisma.trip.update({
      where: { id: BOOKING_TRIP_ID },
      data: { status: "CANCELLED" },
    });

    const cancelledTrip = await createBookingRequest([seatId("A2")]);

    expect(cancelledTrip.response.status).toBe(409);
    expect(cancelledTrip.body.message).toContain(
      "not open for booking"
    );
  });

  it("never confirms a booking that expires while confirmation runs", async () => {
    const created = await createBookingRequest([seatId("A1")]);

    await prisma.booking.update({
      where: { id: created.body.data.id },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });

    const results = await Promise.allSettled([
      confirmBooking(created.body.data.id),
      expirePendingBookings({ now: new Date() }),
    ]);

    const rejection = results.find(
      (result) => result.status === "rejected"
    );

    if (rejection) {
      expect(rejection.reason).toMatchObject({
        statusCode: 409,
        message: "Booking has expired",
      });
    }

    const booking = await prisma.booking.findUnique({
      where: { id: created.body.data.id },
      include: { seats: true, statusAudits: true },
    });

    expect(booking.status).toBe("EXPIRED");
    expect(booking.confirmedAt).toBeNull();
    expect(booking.seats.every((seat) => !seat.isActive)).toBe(true);
    expect(
      booking.statusAudits.some(
        (audit) => audit.newStatus === "CONFIRMED"
      )
    ).toBe(false);

    const seat = await prisma.tripSeat.findUnique({
      where: { id: seatId("A1") },
      select: { status: true },
    });

    expect(seat.status).toBe("AVAILABLE");
  });

  it("publishes seat lifecycle events only when a Socket.IO instance is wired", () => {
    const calls = [];    const fakeIo = {
      to(room) {
        return {
          emit(event, payload) {
            calls.push({ room, event, payload });
          },
        };
      },
    };

    try {
      setSeatEventsIo(fakeIo);

      const emitted = emitSeatAvailabilityUpdates([
        {
          tripId: BOOKING_TRIP_ID,
          seatId: 501,
          seatNumber: "A1",
          status: "LOCKED",
          bookable: false,
          updatedAt: "2030-01-15T00:00:00.000Z",
        },
        {
          tripId: BOOKING_TRIP_ID,
          seatId: 502,
          seatNumber: "A2",
          status: "AVAILABLE",
          bookable: true,
          updatedAt: "2030-01-15T00:00:00.000Z",
        },
      ]);

      expect(emitted).toBe(2);
      expect(calls).toHaveLength(2);
      expect(calls[0]).toEqual({
        room: `trip:${BOOKING_TRIP_ID}:seats`,
        event: "seatAvailabilityUpdated",
        payload: {
          tripId: BOOKING_TRIP_ID,
          seatId: 501,
          seatNumber: "A1",
          status: "LOCKED",
          bookable: false,
          updatedAt: "2030-01-15T00:00:00.000Z",
        },
      });

      setSeatEventsIo(null);

      expect(
        emitSeatAvailabilityUpdates([
          {
            tripId: BOOKING_TRIP_ID,
            seatId: 503,
            seatNumber: "A3",
            status: "AVAILABLE",
            bookable: true,
          },
        ])
      ).toBe(0);
      expect(calls).toHaveLength(2);
    } finally {
      setSeatEventsIo(null);
    }
  });

  it("takes passenger identity from authentication, not the request body", async () => {
    const spoofed = await api("/api/bookings", {
      method: "POST",
      body: JSON.stringify({
        tripId: BOOKING_TRIP_ID,
        seatIds: [seatId("A1")],
        passengerId: otherPassengerId,
      }),
    });

    expect(spoofed.response.status).toBe(201);
    expect(spoofed.body.data.passengerId).toBe(bookingPassengerId);

    const cancelByOther = await api(
      `/api/bookings/${spoofed.body.data.id}/cancel`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${otherAccessToken}`,
        },
      }
    );

    expect(cancelByOther.response.status).toBe(404);
    expect(cancelByOther.body.message).toBe("Booking not found");

    const stored = await prisma.booking.findUnique({
      where: { id: spoofed.body.data.id },
    });
    const seat = await prisma.tripSeat.findUnique({
      where: { id: seatId("A1") },
      select: { status: true },
    });

    expect(stored.status).toBe("PENDING");
    expect(seat.status).toBe("LOCKED");
  });

  it("prevents two passengers from locking the same seat concurrently", async () => {
    const [first, second] = await Promise.all([
      createBookingForTrip(
        BOOKING_TRIP_ID,
        [seatId("B2")],
        accessToken
      ),
      createBookingForTrip(
        BOOKING_TRIP_ID,
        [seatId("B2")],
        otherAccessToken
      ),
    ]);

    const statuses = [first.response.status, second.response.status].sort(
      (a, b) => a - b
    );

    expect(statuses).toEqual([201, 409]);

    const activeAssignments = await prisma.bookingSeat.count({
      where: {
        tripSeatId: seatId("B2"),
        isActive: true,
      },
    });

    expect(activeAssignments).toBe(1);
    expect(await prisma.booking.count({
      where: { tripId: BOOKING_TRIP_ID },
    })).toBe(1);
  });

  it("returns only the owner's bookings with pagination, filters and stable order", async () => {
    const first = await createBookingRequest([seatId("A1")]);
    const second = await createBookingRequest([seatId("A2")]);
    const third = await createBookingRequest([seatId("A3")]);

    await createBookingForTrip(
      OTHER_TRIP_ID,
      [otherTripSeatIds[0]],
      otherAccessToken
    );

    const pageOne = await api(
      "/api/passengers/me/bookings?page=1&limit=2"
    );

    expect(pageOne.response.status).toBe(200);
    expect(pageOne.body.data.bookings).toHaveLength(2);
    expect(pageOne.body.data.pagination).toMatchObject({
      page: 1,
      limit: 2,
      total: 3,
      totalPages: 2,
    });

    const pageTwo = await api(
      "/api/passengers/me/bookings?page=2&limit=2"
    );

    expect(pageTwo.response.status).toBe(200);
    expect(pageTwo.body.data.bookings).toHaveLength(1);

    const pageIds = [
      ...pageOne.body.data.bookings.map((booking) => booking.id),
      ...pageTwo.body.data.bookings.map((booking) => booking.id),
    ];

    expect(new Set(pageIds).size).toBe(3);
    expect(pageIds).toEqual(
      expect.arrayContaining([
        first.body.data.id,
        second.body.data.id,
        third.body.data.id,
      ])
    );

    const timestamps = [
      ...pageOne.body.data.bookings,
      ...pageTwo.body.data.bookings,
    ].map((booking) => new Date(booking.createdAt).getTime());

    expect([...timestamps].sort((a, b) => b - a)).toEqual(timestamps);

    const pending = await api(
      "/api/passengers/me/bookings?status=PENDING&limit=50"
    );

    expect(pending.response.status).toBe(200);
    expect(pending.body.data.bookings).toHaveLength(3);
    expect(
      pending.body.data.bookings.every(
        (booking) => booking.status === "PENDING"
      )
    ).toBe(true);

    const otherHistory = await api(
      "/api/passengers/me/bookings?limit=50",
      {
        headers: {
          Authorization: `Bearer ${otherAccessToken}`,
        },
      }
    );

    expect(otherHistory.response.status).toBe(200);
    expect(
      otherHistory.body.data.bookings.some((booking) =>
        pageIds.includes(booking.id)
      )
    ).toBe(false);
    expect(otherHistory.body.data.bookings[0].tripId).toBe(
      OTHER_TRIP_ID
    );
    expect(otherHistory.body.data.bookings[0].seats).toHaveLength(1);
    expect(
      otherHistory.body.data.bookings[0].trip.journeyDate
    ).toBeTruthy();
  });

  it("rejects confirmation of cancelled bookings and serializes concurrent confirmations", async () => {
    const cancelled = await createBookingRequest([seatId("A1")]);

    const cancel = await api(
      `/api/bookings/${cancelled.body.data.id}/cancel`,
      { method: "POST" }
    );

    expect(cancel.response.status).toBe(200);

    await expect(
      confirmBooking(cancelled.body.data.id)
    ).rejects.toMatchObject({
      statusCode: 409,
      message: "Booking is cancelled",
    });

    const racing = await createBookingRequest([seatId("A2")]);

    const results = await Promise.allSettled([
      confirmBooking(racing.body.data.id),
      confirmBooking(racing.body.data.id),
    ]);

    const fulfilled = results.filter(
      (result) => result.status === "fulfilled"
    );
    const rejected = results.filter(
      (result) => result.status === "rejected"
    );

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toMatchObject({
      statusCode: 409,
      message: "Booking is already confirmed",
    });

    const stored = await prisma.booking.findUnique({
      where: { id: racing.body.data.id },
      include: { statusAudits: true },
    });

    expect(stored.status).toBe("CONFIRMED");
    expect(
      stored.statusAudits.filter(
        (audit) => audit.newStatus === "CONFIRMED"
      )
    ).toHaveLength(1);
  });
});
