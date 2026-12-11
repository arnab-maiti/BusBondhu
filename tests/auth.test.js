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
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { OPERATOR_MAIN_ID } from "./support/fixtures.js";
import { assertTestDatabaseIdentity } from "./support/database-safety.js";
import { createGuardedTestPrisma } from "./support/test-prisma.js";
import {
  getAuthConfig,
  durationToMs,
} from "../src/utils/authConfig.js";
import { getRefreshCookieOptions } from "../src/utils/authCookies.js";

dotenv.config({ quiet: true });

const AUTH_BUS_ID = 940110;
const AUTH_BUS_NUMBER = "FIXTURE-AUTH-010";
const AUTH_TRIP_ID = 940420;
const OTHER_AUTH_TRIP_ID = 940421;
const AUTH_TRIP_DATE = "2031-02-10";
const PASSENGER_DOMAIN = "@phase6.test";
const REFRESH_COOKIE = "bb_refresh";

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
let tripSeatsByNumber = new Map();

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
    email: `phase6.${sequence}${PASSENGER_DOMAIN}`,
    phone: `+9194${String(sequence).padStart(8, "0")}`,
  };
}

async function registerPassenger(overrides = {}, jar = createJar()) {
  const identity = nextIdentity();
  const payload = {
    fullName: "Phase Six Passenger",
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

async function createBooking(seatNumbers, token, extra = {}) {
  const seatIds = seatNumbers.map(
    (number) => tripSeatsByNumber.get(number)
  );

  return api(`/api/trips/${AUTH_TRIP_ID}/bookings`, {
    method: "POST",
    token,
    body: { seatIds, ...extra },
  });
}

async function phase6PassengerIds() {
  const passengers = await prisma.passenger.findMany({
    where: { email: { endsWith: PASSENGER_DOMAIN } },
    select: { id: true },
  });

  return passengers.map((passenger) => passenger.id);
}

async function cleanupAuthFixtures() {
  await assertTestDatabaseIdentity(prisma);

  const passengerIds = await phase6PassengerIds();

  await prisma.booking.deleteMany({
    where: {
      OR: [
        { tripId: { in: [AUTH_TRIP_ID, OTHER_AUTH_TRIP_ID] } },
        { passengerId: { in: passengerIds } },
      ],
    },
  });

  await prisma.tripSeat.deleteMany({
    where: {
      tripId: { in: [AUTH_TRIP_ID, OTHER_AUTH_TRIP_ID] },
    },
  });
  await prisma.trip.deleteMany({
    where: {
      id: { in: [AUTH_TRIP_ID, OTHER_AUTH_TRIP_ID] },
    },
  });
  await prisma.busSeat.deleteMany({
    where: { busId: AUTH_BUS_ID },
  });
  await prisma.bus.deleteMany({
    where: { id: AUTH_BUS_ID },
  });
}

async function resetAuthState() {
  await assertTestDatabaseIdentity(prisma);

  const passengerIds = await phase6PassengerIds();

  await prisma.booking.deleteMany({
    where: {
      OR: [
        { tripId: { in: [AUTH_TRIP_ID, OTHER_AUTH_TRIP_ID] } },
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
    where: {
      tripId: { in: [AUTH_TRIP_ID, OTHER_AUTH_TRIP_ID] },
    },
    data: { status: "AVAILABLE" },
  });
  await prisma.busSeat.updateMany({
    where: { busId: AUTH_BUS_ID },
    data: { isActive: true },
  });
}

beforeAll(async () => {
  BASE_URL = inject("apiBaseUrl");
  prisma = await createGuardedTestPrisma();
  await assertTestDatabaseIdentity(prisma);

  const databaseModule = await import("../src/config/database.js");
  servicePrisma = databaseModule.prisma;

  await cleanupAuthFixtures();

  await prisma.bus.create({
    data: {
      id: AUTH_BUS_ID,
      busNumber: AUTH_BUS_NUMBER,
      operatorId: OPERATOR_MAIN_ID,
    },
  });

  const busSeats = await prisma.busSeat.createManyAndReturn({
    data: SEAT_DEFINITIONS.map((seat) => ({
      busId: AUTH_BUS_ID,
      ...seat,
    })),
  });

  await prisma.trip.createMany({
    data: [
      {
        id: AUTH_TRIP_ID,
        busId: AUTH_BUS_ID,
        routeId: 940301,
        journeyDate: new Date(`${AUTH_TRIP_DATE}T00:00:00.000Z`),
        departureTime: new Date(`${AUTH_TRIP_DATE}T03:30:00.000Z`),
        arrivalTime: new Date(`${AUTH_TRIP_DATE}T07:30:00.000Z`),
      },
      {
        id: OTHER_AUTH_TRIP_ID,
        busId: AUTH_BUS_ID,
        routeId: 940301,
        journeyDate: new Date(`${AUTH_TRIP_DATE}T00:00:00.000Z`),
        departureTime: new Date(`${AUTH_TRIP_DATE}T09:30:00.000Z`),
        arrivalTime: new Date(`${AUTH_TRIP_DATE}T13:30:00.000Z`),
      },
    ],
  });

  const mainTripSeats = await prisma.tripSeat.createManyAndReturn({
    data: busSeats.map((seat) => ({
      tripId: AUTH_TRIP_ID,
      busSeatId: seat.id,
    })),
  });

  const busSeatsById = new Map(
    busSeats.map((seat) => [seat.id, seat])
  );

  tripSeatsByNumber = new Map(
    mainTripSeats.map((tripSeat) => {
      const busSeat = busSeatsById.get(tripSeat.busSeatId);

      return [busSeat.seatNumber, tripSeat.id];
    })
  );

  await prisma.tripSeat.createMany({
    data: busSeats.slice(0, 2).map((seat) => ({
      tripId: OTHER_AUTH_TRIP_ID,
      busSeatId: seat.id,
    })),
  });
});

beforeEach(async () => {
  await resetAuthState();
});

afterAll(async () => {
  if (prisma) {
    await cleanupAuthFixtures();
    const passengerIds = await phase6PassengerIds();

    if (passengerIds.length > 0) {
      await prisma.passenger.deleteMany({
        where: { id: { in: passengerIds } },
      });
    }
  }

  await servicePrisma?.$disconnect().catch(() => {});
  await prisma?.$disconnect();
});

describe("Phase 6 passenger authentication and authorization", () => {
  it("registers a passenger with normalized identity, tokens and a cookie", async () => {
    const email = `Phase6.Normalized${PASSENGER_DOMAIN}`;
    const phone = "+91 94000-00123";
    const jar = createJar();

    const { response, body, setCookies } = await api(
      "/api/auth/register",
      {
        method: "POST",
        jar,
        body: {
          fullName: "  Normalized   Passenger ",
          email,
          phone,
          password: STRONG_PASSWORD,
        },
      }
    );

    expect(response.status).toBe(201);
    expect(body.success).toBe(true);
    expect(body.data.passenger).toMatchObject({
      fullName: "Normalized Passenger",
      email: email.toLowerCase(),
      phone: "+919400000123",
      isActive: true,
      emailVerified: false,
      phoneVerified: false,
    });
    expect(body.data.accessToken).toEqual(expect.any(String));
    expect(body.data).not.toHaveProperty("refreshToken");
    expect(JSON.stringify(body)).not.toContain("bbr_");
    expect(body.data.tokenType).toBe("Bearer");
    expect(JSON.stringify(body)).not.toContain("passwordHash");
    expect(jar.refresh).toEqual(expect.any(String));

    const refreshHeader = findRefreshHeader(setCookies);

    expect(refreshHeader).toContain("HttpOnly");
    expect(refreshHeader).toContain("SameSite=Lax");

    const stored = await prisma.passenger.findUnique({
      where: { email: email.toLowerCase() },
    });

    expect(stored).not.toBeNull();
    expect(stored.phone).toBe("+919400000123");
  });

  it("rejects duplicate email and duplicate phone registration", async () => {
    const first = await registerPassenger();
    const firstIdentity = first.payload;

    const duplicateEmail = await api("/api/auth/register", {
      method: "POST",
      body: {
        fullName: "Duplicate Email",
        email: firstIdentity.email.toUpperCase(),
        phone: nextIdentity().phone,
        password: STRONG_PASSWORD,
      },
    });

    expect(duplicateEmail.response.status).toBe(409);
    expect(duplicateEmail.body.message).toBe(
      "Email or phone is already registered"
    );

    const duplicatePhone = await api("/api/auth/register", {
      method: "POST",
      body: {
        fullName: "Duplicate Phone",
        email: nextIdentity().email,
        phone: firstIdentity.phone,
        password: STRONG_PASSWORD,
      },
    });

    expect(duplicatePhone.response.status).toBe(409);
  });

  it("hashes passwords and never returns password hashes", async () => {
    const registered = await registerPassenger();

    expect(registered.response.status).toBe(201);

    const stored = await prisma.passenger.findUnique({
      where: { email: registered.payload.email },
      select: { passwordHash: true },
    });

    expect(stored.passwordHash).not.toBe(STRONG_PASSWORD);
    expect(stored.passwordHash.startsWith("$2")).toBe(true);
    expect(
      await bcrypt.compare(STRONG_PASSWORD, stored.passwordHash)
    ).toBe(true);

    const login = await loginPassenger(
      registered.payload.email,
      STRONG_PASSWORD
    );

    expect(login.response.status).toBe(200);
    expect(JSON.stringify(login.body)).not.toContain("passwordHash");

    const me = await api("/api/passengers/me", {
      token: login.body.data.accessToken,
    });

    expect(me.response.status).toBe(200);
    expect(JSON.stringify(me.body)).not.toContain("passwordHash");
  });

  it("logs in with valid credentials and issues a session", async () => {
    const registered = await registerPassenger();

    const login = await loginPassenger(
      registered.payload.email,
      STRONG_PASSWORD
    );

    expect(login.response.status).toBe(200);
    expect(login.body.data.passenger.id).toBe(
      registered.body.data.passenger.id
    );
    expect(login.body.data.accessToken).toEqual(expect.any(String));
    expect(login.body.data).not.toHaveProperty("refreshToken");
    expect(login.jar.refresh).toEqual(expect.any(String));

    const sessions = await prisma.passengerSession.count({
      where: {
        passengerId: registered.body.data.passenger.id,
        revokedAt: null,
      },
    });

    expect(sessions).toBe(2);
  });

  it("rejects invalid credentials with a generic error", async () => {
    const registered = await registerPassenger();

    const wrongPassword = await api("/api/auth/login", {
      method: "POST",
      body: {
        email: registered.payload.email,
        password: "WrongPassword123!",
      },
    });
    const unknownEmail = await api("/api/auth/login", {
      method: "POST",
      body: {
        email: "unknown-phase6@phase6.test",
        password: STRONG_PASSWORD,
      },
    });

    expect(wrongPassword.response.status).toBe(401);
    expect(unknownEmail.response.status).toBe(401);
    expect(wrongPassword.body.message).toBe(
      "Invalid email or password"
    );
    expect(unknownEmail.body.message).toBe(
      "Invalid email or password"
    );
  });

  it("rejects inactive passengers on login and authenticated requests", async () => {
    const registered = await registerPassenger();

    await prisma.passenger.update({
      where: { id: registered.body.data.passenger.id },
      data: { isActive: false },
    });

    const login = await api("/api/auth/login", {
      method: "POST",
      body: {
        email: registered.payload.email,
        password: STRONG_PASSWORD,
      },
    });

    expect(login.response.status).toBe(403);
    expect(login.body.message).toBe("Account is inactive");

    const me = await api("/api/passengers/me", {
      token: registered.body.data.accessToken,
    });

    expect(me.response.status).toBe(401);
  });

  it("authenticates requests with a valid access token", async () => {
    const registered = await registerPassenger();

    const me = await api("/api/passengers/me", {
      token: registered.body.data.accessToken,
    });

    expect(me.response.status).toBe(200);
    expect(me.body.data.id).toBe(
      registered.body.data.passenger.id
    );
    expect(me.body.data.email).toBe(registered.payload.email);
  });

  it("rejects missing, malformed, expired and wrong-type tokens", async () => {
    const registered = await registerPassenger();
    const config = getAuthConfig();
    const claims = {
      sub: String(registered.body.data.passenger.id),
      sid: 1,
      ver: 0,
      type: "access",
    };
    const signingOptions = {
      algorithm: "HS256",
      issuer: config.accessIssuer,
      audience: config.accessAudience,
    };

    const missing = await api("/api/passengers/me");
    const malformed = await api("/api/passengers/me", {
      token: "not-a-real-token",
    });
    const wrongSecret = jwt.sign(claims, "wrong-secret", {
      ...signingOptions,
      expiresIn: "5m",
    });
    const expired = jwt.sign(claims, config.accessSecret, {
      ...signingOptions,
      expiresIn: -1,
    });
    const wrongType = jwt.sign(
      { ...claims, type: "refresh" },
      config.accessSecret,
      { ...signingOptions, expiresIn: "5m" }
    );

    for (const token of [
      undefined,
      malformed,
      wrongSecret,
      expired,
      wrongType,
    ]) {
      const result = await api("/api/passengers/me", { token });
      expect(result.response.status).toBe(401);
      expect(result.body.success).toBe(false);
    }

    expect(missing.response.status).toBe(401);
  });

  it("rotates refresh tokens and revokes the previous session", async () => {
    const registered = await registerPassenger();
    const firstRefresh = registered.jar.refresh;

    const refreshed = await api("/api/auth/refresh", {
      method: "POST",
      jar: registered.jar,
    });

    expect(refreshed.response.status).toBe(200);
    expect(registered.jar.refresh).not.toBe(firstRefresh);
    expect(refreshed.body.data.accessToken).toEqual(
      expect.any(String)
    );
    expect(refreshed.body.data).not.toHaveProperty("refreshToken");

    const sessions = await prisma.passengerSession.findMany({
      where: {
        passengerId: registered.body.data.passenger.id,
      },
      orderBy: { id: "asc" },
    });

    expect(sessions).toHaveLength(2);
    expect(sessions[0].revokedAt).not.toBeNull();
    expect(sessions[0].replacedBySessionId).toBe(sessions[1].id);
    expect(sessions[1].revokedAt).toBeNull();

    const secondRefresh = await api("/api/auth/refresh", {
      method: "POST",
      jar: registered.jar,
    });

    expect(secondRefresh.response.status).toBe(200);
  });

  it("rejects reuse of a revoked refresh token and revokes the family", async () => {
    const registered = await registerPassenger();
    const firstRefresh = registered.jar.refresh;

    const refreshed = await api("/api/auth/refresh", {
      method: "POST",
      jar: registered.jar,
    });

    expect(refreshed.response.status).toBe(200);

    const staleJar = { refresh: firstRefresh };
    const reuse = await api("/api/auth/refresh", {
      method: "POST",
      jar: staleJar,
    });

    expect(reuse.response.status).toBe(401);
    expect(reuse.body.message).toBe(
      "Refresh token has been revoked"
    );

    const rotated = await api("/api/auth/refresh", {
      method: "POST",
      jar: registered.jar,
    });

    expect(rotated.response.status).toBe(401);

    const activeSessions = await prisma.passengerSession.count({
      where: {
        passengerId: registered.body.data.passenger.id,
        revokedAt: null,
      },
    });

    expect(activeSessions).toBe(0);
  });

  it("revokes the current session on logout and stays idempotent", async () => {
    const registered = await registerPassenger();
    const refreshToken = registered.jar.refresh;

    const firstLogout = await api("/api/auth/logout", {
      method: "POST",
      jar: registered.jar,
    });
    const secondLogout = await api("/api/auth/logout", {
      method: "POST",
      jar: registered.jar,
    });

    expect(firstLogout.response.status).toBe(200);
    expect(secondLogout.response.status).toBe(200);
    expect(registered.jar.refresh).toBeNull();

    const refresh = await api("/api/auth/refresh", {
      method: "POST",
      jar: { refresh: refreshToken },
    });

    expect(refresh.response.status).toBe(401);
  });

  it("logs out all passenger sessions without affecting other passengers", async () => {
    const first = await registeredSession();
    const secondLogin = await loginPassenger(
      first.payload.email,
      STRONG_PASSWORD
    );
    const other = await registeredSession();

    const logoutAll = await api("/api/auth/logout-all", {
      method: "POST",
      token: first.accessToken,
    });

    expect(logoutAll.response.status).toBe(200);
    expect(logoutAll.body.data.revokedSessions).toBeGreaterThanOrEqual(
      2
    );

    for (const jar of [first.jar, secondLogin.jar]) {
      const refresh = await api("/api/auth/refresh", {
        method: "POST",
        jar,
      });

      expect(refresh.response.status).toBe(401);
    }

    const otherRefresh = await api("/api/auth/refresh", {
      method: "POST",
      jar: other.jar,
    });

    expect(otherRefresh.response.status).toBe(200);
  });

  it("returns the authenticated passenger profile", async () => {
    const registered = await registerPassenger();

    const me = await api("/api/passengers/me", {
      token: registered.body.data.accessToken,
    });

    expect(me.response.status).toBe(200);
    expect(me.body.data).toMatchObject({
      id: registered.body.data.passenger.id,
      fullName: "Phase Six Passenger",
      email: registered.payload.email,
      phone: registered.payload.phone,
      isActive: true,
      emailVerified: false,
      phoneVerified: false,
    });
    expect(me.body.data.createdAt).toEqual(expect.any(String));
    expect(me.body.data).not.toHaveProperty("passwordHash");
  });

  it("updates allowed profile fields and rejects restricted changes", async () => {
    const passenger = await registeredSession();
    const other = await registeredSession();

    const emailChange = await api("/api/passengers/me", {
      method: "PATCH",
      token: passenger.accessToken,
      body: { email: "changed@phase6.test" },
    });
    const statusChange = await api("/api/passengers/me", {
      method: "PATCH",
      token: passenger.accessToken,
      body: { isActive: false },
    });
    const duplicatePhone = await api("/api/passengers/me", {
      method: "PATCH",
      token: passenger.accessToken,
      body: { phone: other.payload.phone },
    });
    const update = await api("/api/passengers/me", {
      method: "PATCH",
      token: passenger.accessToken,
      body: {
        fullName: "Updated Passenger Name",
        phone: "+919400009999",
      },
    });

    expect(emailChange.response.status).toBe(400);
    expect(statusChange.response.status).toBe(400);
    expect(duplicatePhone.response.status).toBe(409);
    expect(update.response.status).toBe(200);
    expect(update.body.data).toMatchObject({
      fullName: "Updated Passenger Name",
      phone: "+919400009999",
    });
  });

  it("changes the password and revokes other sessions and access tokens", async () => {
    const first = await registeredSession();
    const secondLogin = await loginPassenger(
      first.payload.email,
      STRONG_PASSWORD
    );

    expect(secondLogin.response.status).toBe(200);

    const wrongCurrent = await api(
      "/api/passengers/me/change-password",
      {
        method: "POST",
        token: first.accessToken,
        body: {
          currentPassword: "WrongPassword123!",
          newPassword: NEW_PASSWORD,
        },
      }
    );

    expect(wrongCurrent.response.status).toBe(401);

    const changed = await api(
      "/api/passengers/me/change-password",
      {
        method: "POST",
        token: first.accessToken,
        body: {
          currentPassword: STRONG_PASSWORD,
          newPassword: NEW_PASSWORD,
        },
      }
    );

    expect(changed.response.status).toBe(200);
    expect(changed.body.data.sessionsRevoked).toBeGreaterThanOrEqual(1);

    const oldAccess = await api("/api/passengers/me", {
      token: first.accessToken,
    });

    expect(oldAccess.response.status).toBe(401);

    const keptCurrent = await api("/api/auth/refresh", {
      method: "POST",
      jar: first.jar,
    });

    expect(keptCurrent.response.status).toBe(200);
    expect(keptCurrent.body.data.accessToken).not.toBe(
      first.accessToken
    );

    const refreshedMe = await api("/api/passengers/me", {
      token: keptCurrent.body.data.accessToken,
    });

    expect(refreshedMe.response.status).toBe(200);

    // Reusing the revoked second session must fail and revoke the family.
    const revokedOther = await api("/api/auth/refresh", {
      method: "POST",
      jar: secondLogin.jar,
    });

    expect(revokedOther.response.status).toBe(401);

    const oldLogin = await api("/api/auth/login", {
      method: "POST",
      body: {
        email: first.payload.email,
        password: STRONG_PASSWORD,
      },
    });
    const newLogin = await api("/api/auth/login", {
      method: "POST",
      body: {
        email: first.payload.email,
        password: NEW_PASSWORD,
      },
    });

    expect(oldLogin.response.status).toBe(401);
    expect(newLogin.response.status).toBe(200);
  });

  it("resets a password with a single-use token and revokes sessions", async () => {
    const registered = await registeredSession();

    const forgot = await api("/api/auth/forgot-password", {
      method: "POST",
      body: { email: registered.payload.email },
    });

    expect(forgot.response.status).toBe(200);
    expect(forgot.body.data.resetToken).toEqual(expect.any(String));

    const resetToken = forgot.body.data.resetToken;
    const reset = await api("/api/auth/reset-password", {
      method: "POST",
      body: { token: resetToken, newPassword: NEW_PASSWORD },
    });

    expect(reset.response.status).toBe(200);

    const reuse = await api("/api/auth/reset-password", {
      method: "POST",
      body: { token: resetToken, newPassword: "AnotherPassword789!" },
    });

    expect(reuse.response.status).toBe(400);
    expect(reuse.body.message).toBe(
      "Invalid or expired reset token"
    );

    const oldAccess = await api("/api/passengers/me", {
      token: registered.accessToken,
    });
    const oldRefresh = await api("/api/auth/refresh", {
      method: "POST",
      jar: registered.jar,
    });
    const oldLogin = await api("/api/auth/login", {
      method: "POST",
      body: {
        email: registered.payload.email,
        password: STRONG_PASSWORD,
      },
    });
    const newLogin = await api("/api/auth/login", {
      method: "POST",
      body: {
        email: registered.payload.email,
        password: NEW_PASSWORD,
      },
    });

    expect(oldAccess.response.status).toBe(401);
    expect(oldRefresh.response.status).toBe(401);
    expect(oldLogin.response.status).toBe(401);
    expect(newLogin.response.status).toBe(200);

    const unknown = await api("/api/auth/forgot-password", {
      method: "POST",
      body: { email: "missing-phase6@phase6.test" },
    });

    expect(unknown.response.status).toBe(200);
    expect(unknown.body.data.resetToken).toBeUndefined();
  });

  it("requires authentication and assigns booking ownership from the token", async () => {
    const owner = await registeredSession();
    const other = await registeredSession();

    const unauthenticated = await createBooking(["A1", "A2"]);

    expect(unauthenticated.response.status).toBe(401);

    const created = await createBooking(["A1", "A2"], owner.accessToken, {
      passengerId: other.passenger.id,
    });

    expect(created.response.status).toBe(201);
    expect(created.body.data.passengerId).toBe(
      owner.passenger.id
    );

    const stored = await prisma.booking.findUnique({
      where: { id: created.body.data.id },
      select: { passengerId: true },
    });

    expect(stored.passengerId).toBe(owner.passenger.id);
  });

  it("prevents access to another passenger's booking by id or reference", async () => {
    const owner = await registeredSession();
    const other = await registeredSession();

    const created = await createBooking(["A1"], owner.accessToken);

    expect(created.response.status).toBe(201);

    const ownerById = await api(
      `/api/bookings/${created.body.data.id}`,
      { token: owner.accessToken }
    );
    const ownerByReference = await api(
      `/api/bookings/reference/${created.body.data.bookingReference}`,
      { token: owner.accessToken }
    );
    const otherById = await api(
      `/api/bookings/${created.body.data.id}`,
      { token: other.accessToken }
    );
    const otherByReference = await api(
      `/api/bookings/reference/${created.body.data.bookingReference}`,
      { token: other.accessToken }
    );

    expect(ownerById.response.status).toBe(200);
    expect(ownerByReference.response.status).toBe(200);
    expect(otherById.response.status).toBe(404);
    expect(otherByReference.response.status).toBe(404);
    expect(otherById.body.message).toBe("Booking not found");
    expect(otherByReference.body.message).toBe("Booking not found");
  });

  it("prevents another passenger from cancelling a booking", async () => {
    const owner = await registeredSession();
    const other = await registeredSession();

    const created = await createBooking(["A1"], owner.accessToken);
    const otherCancel = await api(
      `/api/bookings/${created.body.data.id}/cancel`,
      { method: "POST", token: other.accessToken }
    );

    expect(otherCancel.response.status).toBe(404);

    const stored = await prisma.booking.findUnique({
      where: { id: created.body.data.id },
      select: { status: true },
    });

    expect(stored.status).toBe("PENDING");

    const ownerCancel = await api(
      `/api/bookings/${created.body.data.id}/cancel`,
      { method: "POST", token: owner.accessToken }
    );

    expect(ownerCancel.response.status).toBe(200);
    expect(ownerCancel.body.data.status).toBe("CANCELLED");
  });

  it("does not allow passenger confirmation to bypass the payment boundary", async () => {
    const owner = await registeredSession();
    const created = await createBooking(["A1", "A3"], owner.accessToken);

    const confirmation = await api(
      `/api/bookings/${created.body.data.id}/confirm`,
      { method: "POST", token: owner.accessToken }
    );
    const anonymous = await api(
      `/api/bookings/${created.body.data.id}/confirm`,
      { method: "POST" }
    );

    expect(confirmation.response.status).toBe(403);
    expect(confirmation.body.message).toContain(
      "payment verification"
    );
    expect(anonymous.response.status).toBe(401);

    const stored = await prisma.booking.findUnique({
      where: { id: created.body.data.id },
      include: { seats: true },
    });

    expect(stored.status).toBe("PENDING");
    expect(stored.confirmedAt).toBeNull();
    expect(stored.seats.every((seat) => seat.isActive)).toBe(true);

    const seats = await prisma.tripSeat.findMany({
      where: {
        id: {
          in: [tripSeatsByNumber.get("A1"), tripSeatsByNumber.get("A3")],
        },
      },
    });

    expect(seats.every((seat) => seat.status === "LOCKED")).toBe(
      true
    );
  });
});

describe("Phase 6.1 refresh cookie transport", () => {
  it("issues an HttpOnly refresh cookie on login and never returns it in JSON", async () => {
    const registered = await registerPassenger();
    const session = await loginPassenger(
      registered.payload.email,
      STRONG_PASSWORD
    );

    expect(session.response.status).toBe(200);
    expect(session.body.data).not.toHaveProperty("refreshToken");
    expect(JSON.stringify(session.body)).not.toContain("bbr_");

    const header = findRefreshHeader(session.setCookies);

    expect(header).not.toBeNull();
    expect(header).toContain("HttpOnly");
    expect(header).toContain("SameSite=Lax");
    expect(header).toContain("Path=/api/auth");

    const config = getAuthConfig();
    const maxAgeSeconds = Math.floor(config.refreshTokenTtlMs / 1000);

    expect(header).toContain(`Max-Age=${maxAgeSeconds}`);
    expect(header).not.toContain("Secure");
  });

  it("rotates the refresh cookie on refresh", async () => {
    const registered = await registerPassenger();
    const firstRefresh = registered.jar.refresh;

    const refreshed = await api("/api/auth/refresh", {
      method: "POST",
      jar: registered.jar,
    });

    expect(refreshed.response.status).toBe(200);
    expect(registered.jar.refresh).toEqual(expect.any(String));
    expect(registered.jar.refresh).not.toBe(firstRefresh);
    expect(findRefreshHeader(refreshed.setCookies)).toContain(
      "HttpOnly"
    );
  });

  it("clears the refresh cookie on logout", async () => {
    const registered = await registerPassenger();

    expect(registered.jar.refresh).toEqual(expect.any(String));

    const logout = await api("/api/auth/logout", {
      method: "POST",
      jar: registered.jar,
    });
    const header = findRefreshHeader(logout.setCookies);

    expect(logout.response.status).toBe(200);
    expect(header).not.toBeNull();
    expect(header).toMatch(new RegExp(`^${REFRESH_COOKIE}=;`));
    expect(header).toMatch(
      /(?:Max-Age=0|Expires=Thu, 01 Jan 1970)/i
    );
    expect(registered.jar.refresh).toBeNull();
  });

  it("respects cookie environment configuration", () => {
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
      process.env.AUTH_COOKIE_NAME = "custom_refresh";
      process.env.AUTH_COOKIE_PATH = "/api/auth";
      process.env.AUTH_COOKIE_DOMAIN = "";
      process.env.REFRESH_TOKEN_EXPIRES_IN = "2h";

      const config = getAuthConfig();
      const options = getRefreshCookieOptions(config);

      expect(config.cookie).toMatchObject({
        name: "custom_refresh",
        path: "/api/auth",
        secure: true,
        sameSite: "strict",
        maxAgeMs: durationToMs("2h"),
      });
      expect(options).toMatchObject({
        httpOnly: true,
        secure: true,
        sameSite: "strict",
        path: "/api/auth",
        maxAge: durationToMs("2h"),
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

async function registeredSession() {
  const registered = await registerPassenger();

  return {
    payload: registered.payload,
    passenger: registered.body.data.passenger,
    accessToken: registered.body.data.accessToken,
    jar: registered.jar,
  };
}
