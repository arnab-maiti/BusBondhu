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
import { createHash } from "node:crypto";
import { OPERATOR_MAIN_ID } from "./support/fixtures.js";
import { assertTestDatabaseIdentity } from "./support/database-safety.js";
import { createGuardedTestPrisma } from "./support/test-prisma.js";
import {
  getAuthConfig,
  durationToMs,
} from "../src/utils/authConfig.js";
import { getRefreshCookieOptions } from "../src/utils/authCookies.js";
import { sendPasswordResetEmail } from "../src/services/email.service.js";

dotenv.config({ quiet: true });

const BUS_ID = 940111;
const BUS_NUMBER = "FIXTURE-AUTH-HARDENING-011";
const TRIP_ID = 940430;
const OTHER_TRIP_ID = 940431;
const TRIP_DATE = "2031-03-10";
const PASSENGER_DOMAIN = "@phase6-1.test";
const REFRESH_COOKIE = "bb_refresh";
const ROUTE_ID = 940301;

const STRONG_PASSWORD = "StrongPassword123!";
const NEW_PASSWORD = "NewStrongPassword456!";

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
    rowNumber: 2,
    columnNumber: 1,
    deck: 1,
    seatType: "SLEEPER",
  },
  {
    seatNumber: "A4",
    rowNumber: 2,
    columnNumber: 2,
    deck: 1,
    seatType: "LADIES",
  },
];

let BASE_URL;
let prisma;
let servicePrisma;
let sequence = 0;
let bookingSequence = 0;
let mainSeatsByNumber = new Map();
let otherSeatsByNumber = new Map();

function createJar() {
  return { refresh: null };
}

function parseRefreshCookie(setCookies) {
  for (const header of setCookies) {
    const [pair] = header.split(";");
    const separator = pair.indexOf("=");

    if (separator === -1) {
      continue;
    }

    const name = pair.slice(0, separator).trim();

    if (name !== REFRESH_COOKIE) {
      continue;
    }

    const value = pair.slice(separator + 1).trim();

    return value === "" || /max-age=0/i.test(header) ? null : value;
  }

  return undefined;
}

function findRefreshHeader(setCookies) {
  return (
    setCookies.find((header) =>
      header.startsWith(`${REFRESH_COOKIE}=`)
    ) ?? null
  );
}

async function api(
  path,
  { method = "GET", token, body, jar, origin, referer } = {}
) {
  const headers = {};

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  // Cookie-jar calls model a real browser, which sends Origin on state-changing
  // requests. Explicit origin/referer arguments still take precedence.
  const hasExplicitOrigin = origin !== undefined || referer !== undefined;
  const browserOrigin =
    !hasExplicitOrigin && jar ? getAuthConfig().frontendOrigins[0] : undefined;
  const resolvedOrigin = origin ?? browserOrigin;

  if (resolvedOrigin) {
    headers.Origin = resolvedOrigin;
  }

  if (referer) {
    headers.Referer = referer;
  }

  if (jar?.refresh) {
    headers.Cookie = `${REFRESH_COOKIE}=${jar.refresh}`;
  }

  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  const payload = await response.json();
  const setCookies = response.headers.getSetCookie();

  if (jar) {
    const nextRefresh = parseRefreshCookie(setCookies);

    if (nextRefresh !== undefined) {
      jar.refresh = nextRefresh;
    }
  }

  return { response, body: payload, setCookies };
}

function nextIdentity() {
  sequence += 1;

  return {
    email: `phase6-1.${sequence}${PASSENGER_DOMAIN}`,
    phone: `+9195${String(sequence).padStart(8, "0")}`,
  };
}

async function registerPassenger(overrides = {}, jar = createJar()) {
  const identity = nextIdentity();
  const payload = {
    fullName: "Phase Six One Passenger",
    email: identity.email,
    phone: identity.phone,
    password: STRONG_PASSWORD,
    ...overrides,
  };

  const result = await api("/api/auth/register", {
    method: "POST",
    body: payload,
    jar,
  });

  return { ...result, payload, jar };
}

async function loginPassenger(email, password) {
  const jar = createJar();
  const result = await api("/api/auth/login", {
    method: "POST",
    body: { email, password },
    jar,
  });

  return { ...result, jar };
}

async function registeredSession() {
  const registered = await registerPassenger();

  return {
    payload: registered.payload,
    passenger: registered.body.data.passenger,
    accessToken: registered.body.data.accessToken,
    jar: registered.jar,
  };
}

function nextReference(label) {
  bookingSequence += 1;

  return `BB-HARD-${label}-${bookingSequence}`;
}

async function createDirectBooking({
  passengerId,
  tripId = TRIP_ID,
  status = "PENDING",
  reference,
  createdAt,
}) {
  return prisma.booking.create({
    data: {
      bookingReference: reference ?? nextReference(status),
      tripId,
      passengerId,
      status,
      totalAmount: "500.00",
      createdAt,
      cancelledAt:
        status === "CANCELLED" ? (createdAt ?? new Date()) : null,
    },
  });
}

async function createApiBooking(token, seatNumber, tripId = TRIP_ID) {
  const seats =
    tripId === TRIP_ID ? mainSeatsByNumber : otherSeatsByNumber;

  return api(`/api/trips/${tripId}/bookings`, {
    method: "POST",
    token,
    body: { seatIds: [seats.get(seatNumber)] },
  });
}

async function hardeningPassengerIds() {
  const passengers = await prisma.passenger.findMany({
    where: { email: { endsWith: PASSENGER_DOMAIN } },
    select: { id: true },
  });

  return passengers.map((passenger) => passenger.id);
}

async function cleanupHardeningFixtures() {
  await assertTestDatabaseIdentity(prisma);

  const passengerIds = await hardeningPassengerIds();

  await prisma.booking.deleteMany({
    where: {
      OR: [
        { tripId: { in: [TRIP_ID, OTHER_TRIP_ID] } },
        { passengerId: { in: passengerIds } },
      ],
    },
  });

  await prisma.tripSeat.deleteMany({
    where: { tripId: { in: [TRIP_ID, OTHER_TRIP_ID] } },
  });
  await prisma.trip.deleteMany({
    where: { id: { in: [TRIP_ID, OTHER_TRIP_ID] } },
  });
  await prisma.busSeat.deleteMany({ where: { busId: BUS_ID } });
  await prisma.bus.deleteMany({ where: { id: BUS_ID } });

  if (passengerIds.length > 0) {
    await prisma.passenger.deleteMany({
      where: { id: { in: passengerIds } },
    });
  }
}

async function resetHardeningState() {
  await assertTestDatabaseIdentity(prisma);

  const passengerIds = await hardeningPassengerIds();

  await prisma.booking.deleteMany({
    where: {
      OR: [
        { tripId: { in: [TRIP_ID, OTHER_TRIP_ID] } },
        { passengerId: { in: passengerIds } },
      ],
    },
  });

  if (passengerIds.length > 0) {
    await prisma.passenger.deleteMany({
      where: { id: { in: passengerIds } },
    });
  }

  await prisma.tripSeat.updateMany({
    where: { tripId: { in: [TRIP_ID, OTHER_TRIP_ID] } },
    data: { status: "AVAILABLE" },
  });
  await prisma.busSeat.updateMany({
    where: { busId: BUS_ID },
    data: { isActive: true },
  });
}

beforeAll(async () => {
  BASE_URL = inject("apiBaseUrl");
  prisma = await createGuardedTestPrisma();
  await assertTestDatabaseIdentity(prisma);

  const databaseModule = await import("../src/config/database.js");
  servicePrisma = databaseModule.prisma;

  await cleanupHardeningFixtures();

  await prisma.bus.create({
    data: {
      id: BUS_ID,
      busNumber: BUS_NUMBER,
      operatorId: OPERATOR_MAIN_ID,
    },
  });

  const busSeats = await prisma.busSeat.createManyAndReturn({
    data: SEAT_DEFINITIONS.map((seat) => ({
      busId: BUS_ID,
      ...seat,
    })),
  });

  await prisma.trip.createMany({
    data: [
      {
        id: TRIP_ID,
        busId: BUS_ID,
        routeId: ROUTE_ID,
        journeyDate: new Date(`${TRIP_DATE}T00:00:00.000Z`),
        departureTime: new Date(`${TRIP_DATE}T04:00:00.000Z`),
        arrivalTime: new Date(`${TRIP_DATE}T08:00:00.000Z`),
      },
      {
        id: OTHER_TRIP_ID,
        busId: BUS_ID,
        routeId: ROUTE_ID,
        journeyDate: new Date(`${TRIP_DATE}T00:00:00.000Z`),
        departureTime: new Date(`${TRIP_DATE}T10:00:00.000Z`),
        arrivalTime: new Date(`${TRIP_DATE}T14:00:00.000Z`),
      },
    ],
  });

  const mainTripSeats = await prisma.tripSeat.createManyAndReturn({
    data: busSeats.map((seat) => ({
      tripId: TRIP_ID,
      busSeatId: seat.id,
    })),
  });
  const otherTripSeats = await prisma.tripSeat.createManyAndReturn({
    data: busSeats.slice(0, 2).map((seat) => ({
      tripId: OTHER_TRIP_ID,
      busSeatId: seat.id,
    })),
  });

  const busSeatsById = new Map(
    busSeats.map((seat) => [seat.id, seat])
  );

  mainSeatsByNumber = new Map(
    mainTripSeats.map((tripSeat) => [
      busSeatsById.get(tripSeat.busSeatId).seatNumber,
      tripSeat.id,
    ])
  );
  otherSeatsByNumber = new Map(
    otherTripSeats.map((tripSeat) => [
      busSeatsById.get(tripSeat.busSeatId).seatNumber,
      tripSeat.id,
    ])
  );
});

beforeEach(async () => {
  await resetHardeningState();
});

afterAll(async () => {
  if (prisma) {
    await cleanupHardeningFixtures();
  }

  await servicePrisma?.$disconnect().catch(() => {});
  await prisma?.$disconnect();
});

describe("Phase 6.1 booking history", () => {
  it("returns the authenticated passenger's bookings with trip, route and seat details", async () => {
    const owner = await registeredSession();

    const created = await createApiBooking(owner.accessToken, "A1");

    expect(created.response.status).toBe(201);

    await prisma.booking.update({
      where: { id: created.body.data.id },
      data: { createdAt: new Date("2031-01-01T00:00:03.000Z") },
    });
    await createDirectBooking({
      passengerId: owner.passenger.id,
      reference: "BB-HARD-OWN-DIRECT",
      createdAt: new Date("2031-01-01T00:00:02.000Z"),
    });

    const list = await api("/api/passengers/me/bookings", {
      token: owner.accessToken,
    });

    expect(list.response.status).toBe(200);
    expect(list.body.data.pagination).toEqual({
      page: 1,
      limit: 10,
      total: 2,
      totalPages: 1,
    });
    expect(list.body.data.bookings).toHaveLength(2);
    expect(
      list.body.data.bookings.every(
        (booking) => booking.passengerId === owner.passenger.id
      )
    ).toBe(true);

    const detailed = list.body.data.bookings.find(
      (booking) => booking.id === created.body.data.id
    );

    expect(detailed.trip).toMatchObject({
      id: TRIP_ID,
      route: { id: ROUTE_ID, code: "FIXTURE-MAIN" },
      bus: { id: BUS_ID, busNumber: BUS_NUMBER },
    });
    expect(detailed.seats[0]).toMatchObject({
      seatNumber: "A1",
      seatType: "SEATER",
    });
    expect(JSON.stringify(list.body)).not.toContain("passwordHash");
  });

  it("never returns another passenger's bookings", async () => {
    const owner = await registeredSession();
    const other = await registeredSession();

    await createDirectBooking({
      passengerId: owner.passenger.id,
      reference: "BB-HARD-ISO-OWN",
    });
    await createDirectBooking({
      passengerId: other.passenger.id,
      reference: "BB-HARD-ISO-OTHER",
    });

    const ownerList = await api("/api/passengers/me/bookings", {
      token: owner.accessToken,
    });
    const otherList = await api("/api/passengers/me/bookings", {
      token: other.accessToken,
    });

    expect(ownerList.response.status).toBe(200);
    expect(
      ownerList.body.data.bookings.map(
        (booking) => booking.bookingReference
      )
    ).toEqual(["BB-HARD-ISO-OWN"]);
    expect(
      JSON.stringify(ownerList.body)
    ).not.toContain("BB-HARD-ISO-OTHER");

    expect(
      otherList.body.data.bookings.map(
        (booking) => booking.bookingReference
      )
    ).toEqual(["BB-HARD-ISO-OTHER"]);

    const anonymous = await api("/api/passengers/me/bookings");

    expect(anonymous.response.status).toBe(401);
  });

  it("paginates deterministically with the newest booking first", async () => {
    const owner = await registeredSession();

    const oldest = await createDirectBooking({
      passengerId: owner.passenger.id,
      reference: "BB-HARD-PAGE-OLDEST",
      createdAt: new Date("2031-01-01T00:00:01.000Z"),
    });
    const middle = await createDirectBooking({
      passengerId: owner.passenger.id,
      reference: "BB-HARD-PAGE-MIDDLE",
      createdAt: new Date("2031-01-01T00:00:02.000Z"),
    });
    const newest = await createDirectBooking({
      passengerId: owner.passenger.id,
      reference: "BB-HARD-PAGE-NEWEST",
      createdAt: new Date("2031-01-01T00:00:03.000Z"),
    });

    const firstPage = await api(
      "/api/passengers/me/bookings?page=1&limit=2",
      { token: owner.accessToken }
    );

    expect(firstPage.response.status).toBe(200);
    expect(firstPage.body.data.pagination).toEqual({
      page: 1,
      limit: 2,
      total: 3,
      totalPages: 2,
    });
    expect(
      firstPage.body.data.bookings.map((booking) => booking.id)
    ).toEqual([newest.id, middle.id]);

    const secondPage = await api(
      "/api/passengers/me/bookings?page=2&limit=2",
      { token: owner.accessToken }
    );

    expect(
      secondPage.body.data.bookings.map((booking) => booking.id)
    ).toEqual([oldest.id]);

    const invalidPage = await api(
      "/api/passengers/me/bookings?page=0",
      { token: owner.accessToken }
    );
    const invalidLimit = await api(
      "/api/passengers/me/bookings?limit=51",
      { token: owner.accessToken }
    );

    expect(invalidPage.response.status).toBe(400);
    expect(invalidLimit.response.status).toBe(400);
  });

  it("filters bookings by status", async () => {
    const owner = await registeredSession();

    await createDirectBooking({
      passengerId: owner.passenger.id,
      status: "PENDING",
      reference: "BB-HARD-STATUS-PENDING",
    });
    await createDirectBooking({
      passengerId: owner.passenger.id,
      status: "CONFIRMED",
      reference: "BB-HARD-STATUS-CONFIRMED",
    });
    await createDirectBooking({
      passengerId: owner.passenger.id,
      status: "CANCELLED",
      reference: "BB-HARD-STATUS-CANCELLED",
    });

    const cancelled = await api(
      "/api/passengers/me/bookings?status=cancelled",
      { token: owner.accessToken }
    );
    const pending = await api(
      "/api/passengers/me/bookings?status=PENDING",
      { token: owner.accessToken }
    );
    const invalid = await api(
      "/api/passengers/me/bookings?status=UNKNOWN",
      { token: owner.accessToken }
    );

    expect(cancelled.response.status).toBe(200);
    expect(cancelled.body.data.pagination.total).toBe(1);
    expect(cancelled.body.data.bookings[0]).toMatchObject({
      bookingReference: "BB-HARD-STATUS-CANCELLED",
      status: "CANCELLED",
    });

    expect(pending.body.data.pagination.total).toBe(1);
    expect(pending.body.data.bookings[0].status).toBe("PENDING");

    expect(invalid.response.status).toBe(400);
    expect(invalid.body.message).toBe("Invalid booking status");
  });
});

describe("Phase 6.1 access-token revocation", () => {
  it("accepts a newly issued access token", async () => {
    const session = await registeredSession();

    const me = await api("/api/passengers/me", {
      token: session.accessToken,
    });

    expect(me.response.status).toBe(200);
    expect(me.body.data.id).toBe(session.passenger.id);
  });

  it("logout-all invalidates previously issued access tokens", async () => {
    const first = await registeredSession();
    const other = await registeredSession();

    const before = await api("/api/passengers/me", {
      token: first.accessToken,
    });

    expect(before.response.status).toBe(200);

    const logoutAll = await api("/api/auth/logout-all", {
      method: "POST",
      token: first.accessToken,
    });

    expect(logoutAll.response.status).toBe(200);

    const after = await api("/api/passengers/me", {
      token: first.accessToken,
    });
    const otherMe = await api("/api/passengers/me", {
      token: other.accessToken,
    });

    expect(after.response.status).toBe(401);
    expect(otherMe.response.status).toBe(200);
  });

  it("password change invalidates previously issued access tokens", async () => {
    const session = await registeredSession();

    const changed = await api(
      "/api/passengers/me/change-password",
      {
        method: "POST",
        token: session.accessToken,
        body: {
          currentPassword: STRONG_PASSWORD,
          newPassword: NEW_PASSWORD,
        },
      }
    );

    expect(changed.response.status).toBe(200);

    const oldAccess = await api("/api/passengers/me", {
      token: session.accessToken,
    });

    expect(oldAccess.response.status).toBe(401);

    const refreshed = await api("/api/auth/refresh", {
      method: "POST",
      jar: session.jar,
    });

    expect(refreshed.response.status).toBe(200);

    const newAccess = await api("/api/passengers/me", {
      token: refreshed.body.data.accessToken,
    });

    expect(newAccess.response.status).toBe(200);
  });

  it("password reset invalidates previously issued access tokens", async () => {
    const session = await registeredSession();

    const forgot = await api("/api/auth/forgot-password", {
      method: "POST",
      body: { email: session.payload.email },
    });

    expect(forgot.body.data.resetToken).toEqual(expect.any(String));

    const reset = await api("/api/auth/reset-password", {
      method: "POST",
      body: {
        token: forgot.body.data.resetToken,
        newPassword: NEW_PASSWORD,
      },
    });

    expect(reset.response.status).toBe(200);

    const oldAccess = await api("/api/passengers/me", {
      token: session.accessToken,
    });
    const oldRefresh = await api("/api/auth/refresh", {
      method: "POST",
      jar: session.jar,
    });
    const oldLogin = await loginPassenger(
      session.payload.email,
      STRONG_PASSWORD
    );
    const newLogin = await loginPassenger(
      session.payload.email,
      NEW_PASSWORD
    );

    expect(oldAccess.response.status).toBe(401);
    expect(oldRefresh.response.status).toBe(401);
    expect(oldLogin.response.status).toBe(401);
    expect(newLogin.response.status).toBe(200);
  });

  it("revoked refresh tokens cannot be reused", async () => {
    const session = await registeredSession();
    const staleRefresh = session.jar.refresh;

    const logout = await api("/api/auth/logout", {
      method: "POST",
      jar: session.jar,
    });

    expect(logout.response.status).toBe(200);

    const reuseAfterLogout = await api("/api/auth/refresh", {
      method: "POST",
      jar: { refresh: staleRefresh },
    });

    expect(reuseAfterLogout.response.status).toBe(401);

    const rotated = await registeredSession();
    const rotatedRefresh = rotated.jar.refresh;

    const refresh = await api("/api/auth/refresh", {
      method: "POST",
      jar: rotated.jar,
    });

    expect(refresh.response.status).toBe(200);

    const reuseAfterRotation = await api("/api/auth/refresh", {
      method: "POST",
      jar: { refresh: rotatedRefresh },
    });

    expect(reuseAfterRotation.response.status).toBe(401);
    expect(reuseAfterRotation.body.message).toBe(
      "Refresh token has been revoked"
    );
  });
});

describe("Phase 6.1 refresh cookie security", () => {
  it("login sets an HttpOnly, scoped refresh cookie", async () => {
    const registered = await registerPassenger();
    const login = await loginPassenger(
      registered.payload.email,
      STRONG_PASSWORD
    );
    const header = findRefreshHeader(login.setCookies);
    const config = getAuthConfig();

    expect(login.response.status).toBe(200);
    expect(header).not.toBeNull();
    expect(header).toContain("HttpOnly");
    expect(header).toContain("SameSite=Lax");
    expect(header).toContain("Path=/api/auth");
    expect(header).toContain(
      `Max-Age=${Math.floor(config.refreshTokenTtlMs / 1000)}`
    );
    expect(header).not.toContain("Secure");
  });

  it("refresh rotates the refresh cookie", async () => {
    const session = await registeredSession();
    const previous = session.jar.refresh;

    const refresh = await api("/api/auth/refresh", {
      method: "POST",
      jar: session.jar,
    });

    expect(refresh.response.status).toBe(200);
    expect(session.jar.refresh).toEqual(expect.any(String));
    expect(session.jar.refresh).not.toBe(previous);
    expect(findRefreshHeader(refresh.setCookies)).toContain(
      "HttpOnly"
    );
  });

  it("logout clears the refresh cookie", async () => {
    const session = await registeredSession();

    const logout = await api("/api/auth/logout", {
      method: "POST",
      jar: session.jar,
    });
    const header = findRefreshHeader(logout.setCookies);

    expect(logout.response.status).toBe(200);
    expect(header).toMatch(new RegExp(`^${REFRESH_COOKIE}=;`));
    expect(header).toMatch(
      /(?:Max-Age=0|Expires=Thu, 01 Jan 1970)/i
    );
    expect(session.jar.refresh).toBeNull();
  });

  it("never returns refresh tokens in JSON", async () => {
    const registered = await registerPassenger();
    const login = await loginPassenger(
      registered.payload.email,
      STRONG_PASSWORD
    );
    const refresh = await api("/api/auth/refresh", {
      method: "POST",
      jar: login.jar,
    });

    for (const result of [registered, login, refresh]) {
      expect(result.body.data).not.toHaveProperty("refreshToken");
      expect(JSON.stringify(result.body)).not.toContain("bbr_");
    }
  });

  it("cookie configuration respects environment settings", () => {
    const previous = {
      sameSite: process.env.AUTH_COOKIE_SAME_SITE,
      secure: process.env.AUTH_COOKIE_SECURE,
      name: process.env.AUTH_COOKIE_NAME,
      path: process.env.AUTH_COOKIE_PATH,
      domain: process.env.AUTH_COOKIE_DOMAIN,
      refresh: process.env.REFRESH_TOKEN_EXPIRES_IN,
    };

    try {
      process.env.AUTH_COOKIE_SAME_SITE = "strict";
      process.env.AUTH_COOKIE_SECURE = "true";
      process.env.AUTH_COOKIE_NAME = "hardening_refresh";
      process.env.AUTH_COOKIE_PATH = "/api/auth";
      process.env.AUTH_COOKIE_DOMAIN = "";
      process.env.REFRESH_TOKEN_EXPIRES_IN = "3h";

      const config = getAuthConfig();

      expect(config.cookie).toMatchObject({
        name: "hardening_refresh",
        path: "/api/auth",
        secure: true,
        sameSite: "strict",
        maxAgeMs: durationToMs("3h"),
      });
      expect(getRefreshCookieOptions(config)).toMatchObject({
        httpOnly: true,
        secure: true,
        sameSite: "strict",
        maxAge: durationToMs("3h"),
      });
    } finally {
      const restore = (name, value) => {
        if (value === undefined) {
          delete process.env[name];
        } else {
          process.env[name] = value;
        }
      };

      restore("AUTH_COOKIE_SAME_SITE", previous.sameSite);
      restore("AUTH_COOKIE_SECURE", previous.secure);
      restore("AUTH_COOKIE_NAME", previous.name);
      restore("AUTH_COOKIE_PATH", previous.path);
      restore("AUTH_COOKIE_DOMAIN", previous.domain);
      restore("REFRESH_TOKEN_EXPIRES_IN", previous.refresh);
    }
  });
});

describe("Phase 6.1 CSRF origin protection", () => {
  it("rejects state-changing requests from untrusted origins", async () => {
    const session = await registeredSession();

    const login = await api("/api/auth/login", {
      method: "POST",
      origin: "https://evil.example",
      body: {
        email: session.payload.email,
        password: STRONG_PASSWORD,
      },
    });
    const forgot = await api("/api/auth/forgot-password", {
      method: "POST",
      referer: "https://evil.example/reset",
      body: { email: session.payload.email },
    });
    const profile = await api("/api/passengers/me", {
      method: "PATCH",
      token: session.accessToken,
      origin: "https://evil.example",
      body: { fullName: "Hijacked Name" },
    });

    expect(login.response.status).toBe(403);
    expect(login.body.message).toBe("Request origin is not allowed");
    expect(forgot.response.status).toBe(403);
    expect(profile.response.status).toBe(403);

    const stored = await prisma.passenger.findUnique({
      where: { id: session.passenger.id },
      select: { fullName: true },
    });

    expect(stored.fullName).not.toBe("Hijacked Name");
  });

  it("allows trusted origins and protects cookie-authenticated refreshes", async () => {
    const session = await registeredSession();
    const trustedOrigin = getAuthConfig().frontendOrigins[0];
    const originalRefresh = session.jar.refresh;

    const blockedOrigin = await api("/api/auth/refresh", {
      method: "POST",
      jar: session.jar,
      origin: "https://evil.example",
    });

    expect(blockedOrigin.response.status).toBe(403);
    expect(session.jar.refresh).toBe(originalRefresh);

    const blockedReferer = await api("/api/auth/refresh", {
      method: "POST",
      jar: session.jar,
      referer: "https://evil.example/app",
    });

    expect(blockedReferer.response.status).toBe(403);
    expect(session.jar.refresh).toBe(originalRefresh);

    const trustedRefresh = await api("/api/auth/refresh", {
      method: "POST",
      jar: session.jar,
      origin: trustedOrigin,
    });
    const trustedLogin = await api("/api/auth/login", {
      method: "POST",
      origin: trustedOrigin,
      body: {
        email: session.payload.email,
        password: STRONG_PASSWORD,
      },
    });

    expect(trustedRefresh.response.status).toBe(200);
    expect(session.jar.refresh).not.toBe(originalRefresh);
    expect(trustedLogin.response.status).toBe(200);
  });
});

describe("Phase 6.1 email and verification foundation", () => {
  it("reports unavailable email delivery honestly", async () => {
    const session = await registeredSession();

    const forgot = await api("/api/auth/forgot-password", {
      method: "POST",
      body: { email: session.payload.email },
    });

    expect(forgot.response.status).toBe(200);
    expect(forgot.body.data.deliveryConfigured).toBe(false);
    expect(forgot.body.message).toContain("No email was sent");

    const direct = await sendPasswordResetEmail({
      to: session.payload.email,
      token: "bbrp_not-a-real-token",
      expiresAt: new Date(Date.now() + 60_000),
      fullName: "Phase Six One Passenger",
    });

    expect(direct).toMatchObject({
      delivered: false,
      reason: "email_provider_not_configured",
    });

    const emailRequest = await api(
      "/api/passengers/me/verifications/email",
      { method: "POST", token: session.accessToken }
    );
    const phoneRequest = await api(
      "/api/passengers/me/verifications/phone",
      { method: "POST", token: session.accessToken }
    );

    expect(emailRequest.body.data.deliveryConfigured).toBe(false);
    expect(emailRequest.body.data.delivered).toBe(false);
    expect(emailRequest.body.message).toContain("No email was sent");
    expect(phoneRequest.body.data.delivered).toBe(false);
    expect(phoneRequest.body.message).toContain("No SMS was sent");
  });

  it("verification tokens are single-use and replaced on re-request", async () => {
    const session = await registeredSession();

    const first = await api(
      "/api/passengers/me/verifications/email",
      { method: "POST", token: session.accessToken }
    );
    const firstToken = first.body.data.verificationToken;

    expect(firstToken).toEqual(expect.any(String));

    const second = await api(
      "/api/passengers/me/verifications/email",
      { method: "POST", token: session.accessToken }
    );
    const secondToken = second.body.data.verificationToken;

    expect(secondToken).toEqual(expect.any(String));
    expect(secondToken).not.toBe(firstToken);

    const replaced = await api("/api/auth/verify-email", {
      method: "POST",
      body: { token: firstToken },
    });

    expect(replaced.response.status).toBe(400);

    const verified = await api("/api/auth/verify-email", {
      method: "POST",
      body: { token: secondToken },
    });

    expect(verified.response.status).toBe(200);
    expect(verified.body.data).toMatchObject({
      verified: true,
      channel: "EMAIL",
    });

    const reuse = await api("/api/auth/verify-email", {
      method: "POST",
      body: { token: secondToken },
    });

    expect(reuse.response.status).toBe(400);

    const stored = await prisma.passenger.findUnique({
      where: { id: session.passenger.id },
      select: { emailVerifiedAt: true },
    });

    expect(stored.emailVerifiedAt).not.toBeNull();

    const tokens = await prisma.passengerVerificationToken.findMany({
      where: { passengerId: session.passenger.id, channel: "EMAIL" },
    });

    expect(tokens).toHaveLength(2);
    expect(tokens.every((token) => token.consumedAt !== null)).toBe(
      true
    );

    const alreadyVerified = await api(
      "/api/passengers/me/verifications/email",
      { method: "POST", token: session.accessToken }
    );

    expect(alreadyVerified.body.data.alreadyVerified).toBe(true);
    expect(alreadyVerified.body.data).not.toHaveProperty(
      "verificationToken"
    );
  });

  it("rejects expired verification tokens and stores only hashes", async () => {
    const session = await registeredSession();

    const requested = await api(
      "/api/passengers/me/verifications/email",
      { method: "POST", token: session.accessToken }
    );
    const token = requested.body.data.verificationToken;

    expect(token).toEqual(expect.any(String));

    const tokenHash = createHash("sha256")
      .update(token, "utf8")
      .digest("hex");
    const stored = await prisma.passengerVerificationToken.findMany({
      where: { passengerId: session.passenger.id, channel: "EMAIL" },
    });

    expect(stored).toHaveLength(1);
    expect(stored[0].tokenHash).toBe(tokenHash);
    expect(stored[0].tokenHash).not.toBe(token);

    await prisma.passengerVerificationToken.updateMany({
      where: {
        passengerId: session.passenger.id,
        channel: "EMAIL",
        consumedAt: null,
      },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    const expired = await api("/api/auth/verify-email", {
      method: "POST",
      body: { token },
    });

    expect(expired.response.status).toBe(400);

    const passenger = await prisma.passenger.findUnique({
      where: { id: session.passenger.id },
      select: { emailVerifiedAt: true },
    });

    expect(passenger.emailVerifiedAt).toBeNull();
  });

  it("only verifies the correct passenger and channel", async () => {
    const first = await registeredSession();
    const second = await registeredSession();

    const emailRequest = await api(
      "/api/passengers/me/verifications/email",
      { method: "POST", token: first.accessToken }
    );
    const phoneRequest = await api(
      "/api/passengers/me/verifications/phone",
      { method: "POST", token: first.accessToken }
    );
    const emailToken = emailRequest.body.data.verificationToken;
    const phoneToken = phoneRequest.body.data.verificationToken;

    expect(emailToken).toEqual(expect.any(String));
    expect(phoneToken).toEqual(expect.any(String));

    const wrongChannelEmail = await api("/api/auth/verify-email", {
      method: "POST",
      body: { token: phoneToken },
    });
    const wrongChannelPhone = await api("/api/auth/verify-phone", {
      method: "POST",
      body: { token: emailToken },
    });

    expect(wrongChannelEmail.response.status).toBe(400);
    expect(wrongChannelPhone.response.status).toBe(400);

    const untouched = await prisma.passenger.findUnique({
      where: { id: first.passenger.id },
      select: { emailVerifiedAt: true, phoneVerifiedAt: true },
    });

    expect(untouched.emailVerifiedAt).toBeNull();
    expect(untouched.phoneVerifiedAt).toBeNull();

    const emailVerified = await api("/api/auth/verify-email", {
      method: "POST",
      body: { token: emailToken },
    });

    expect(emailVerified.response.status).toBe(200);

    const afterEmail = await prisma.passenger.findUnique({
      where: { id: first.passenger.id },
      select: { emailVerifiedAt: true, phoneVerifiedAt: true },
    });
    const otherPassenger = await prisma.passenger.findUnique({
      where: { id: second.passenger.id },
      select: { emailVerifiedAt: true, phoneVerifiedAt: true },
    });

    expect(afterEmail.emailVerifiedAt).not.toBeNull();
    expect(afterEmail.phoneVerifiedAt).toBeNull();
    expect(otherPassenger.emailVerifiedAt).toBeNull();
    expect(otherPassenger.phoneVerifiedAt).toBeNull();

    const phoneVerified = await api("/api/auth/verify-phone", {
      method: "POST",
      body: { token: phoneToken },
    });

    expect(phoneVerified.response.status).toBe(200);

    const afterPhone = await prisma.passenger.findUnique({
      where: { id: first.passenger.id },
      select: { emailVerifiedAt: true, phoneVerifiedAt: true },
    });

    expect(afterPhone.emailVerifiedAt).not.toBeNull();
    expect(afterPhone.phoneVerifiedAt).not.toBeNull();
  });
});
