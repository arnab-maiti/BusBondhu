import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
  inject,
} from "vitest";
import dotenv from "dotenv";
import { assertTestDatabaseIdentity } from "./support/database-safety.js";
import { createGuardedTestPrisma } from "./support/test-prisma.js";

dotenv.config({ quiet: true });

const PASSENGER_DOMAIN = "@phase6-step4.test";
const STRONG_PASSWORD = "StrongPassword123!";
const NEXT_PASSWORD = "ChangedStrongPassword456!";
const WRONG_PASSWORD = "DefinitelyWrong789!";
const RATE_LIMIT_MESSAGE =
  "Too many change-password attempts. Please try again later.";

let BASE_URL;
let prisma;
let sequence = 0;

function nextIdentity() {
  sequence += 1;

  return {
    email: `step4.${sequence}${PASSENGER_DOMAIN}`,
    phone: `+91991000${String(sequence).padStart(4, "0")}`,
  };
}

async function api(path, { method = "GET", token, body, origin } = {}) {
  const headers = {};

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  if (origin) {
    headers.Origin = origin;
  }

  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = await response.json();

  return { status: response.status, body: payload, headers: response.headers };
}

async function registerPassenger() {
  const identity = nextIdentity();
  const result = await api("/api/auth/register", {
    method: "POST",
    body: {
      fullName: "Step Four Passenger",
      email: identity.email,
      phone: identity.phone,
      password: STRONG_PASSWORD,
    },
  });

  expect(result.status).toBe(201);

  return {
    id: result.body.data.passenger.id,
    email: identity.email,
    token: result.body.data.accessToken,
  };
}

async function loginPassenger(email, password) {
  const result = await api("/api/auth/login", {
    method: "POST",
    body: { email, password },
  });

  expect(result.status).toBe(200);

  return result.body.data.accessToken;
}

function changePassword(token, currentPassword, options = {}) {
  return api(
    "/api/passengers/me/change-password",
    {
      method: "POST",
      token,
      body: {
        currentPassword,
        newPassword: NEXT_PASSWORD,
      },
      ...options,
    }
  );
}

function rateLimitKey(passengerId) {
  return `password-change:${passengerId}`;
}

async function attemptRow(passengerId) {
  const rows = await prisma.$queryRaw`
    SELECT "totalHits", "resetTime"
    FROM "PasswordChangeRateLimit"
    WHERE "key" = ${rateLimitKey(passengerId)}
  `;

  return rows[0];
}

async function forceExpiredWindow(passengerId) {
  const past = new Date(Date.now() - 60 * 1000);

  await prisma.$executeRaw`
    UPDATE "PasswordChangeRateLimit"
    SET "resetTime" = ${past}::timestamp
    WHERE "key" = ${rateLimitKey(passengerId)}
  `;
}

async function exhaustFailedAttempts(passenger) {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const result = await changePassword(passenger.token, WRONG_PASSWORD);

    expect(result.status).toBe(401);
  }

  return changePassword(passenger.token, WRONG_PASSWORD);
}

async function cleanupFixtures() {
  if (!prisma) {
    return;
  }

  const passengers = await prisma.passenger.findMany({
    where: { email: { endsWith: PASSENGER_DOMAIN } },
    select: { id: true },
  });

  for (const passenger of passengers) {
    await prisma.$executeRaw`
      DELETE FROM "PasswordChangeRateLimit"
      WHERE "key" = ${rateLimitKey(passenger.id)}
    `;
  }

  await prisma.passenger.deleteMany({
    where: { email: { endsWith: PASSENGER_DOMAIN } },
  });
}

beforeAll(async () => {
  BASE_URL = inject("apiBaseUrl");
  prisma = await createGuardedTestPrisma();
  await assertTestDatabaseIdentity(prisma);
  await cleanupFixtures();
});

afterAll(async () => {
  await cleanupFixtures();
  await prisma?.$disconnect();
});

describe("Step 4 - change-password rate limit", () => {
  it("blocks the eleventh failed attempt with a draft-8 rate-limit response", async () => {
    const passenger = await registerPassenger();

    const blocked = await exhaustFailedAttempts(passenger);

    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({
      success: false,
      message: RATE_LIMIT_MESSAGE,
    });

    expect(blocked.headers.get("ratelimit")).toContain('"change-password"');
    expect(blocked.headers.get("ratelimit")).toContain("r=0");
    expect(blocked.headers.get("ratelimit-policy")).toContain("q=10");
    expect(blocked.headers.get("ratelimit-policy")).toContain("w=900");
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
  });

  it("does not make a successful change consume the failed-attempt budget", async () => {
    const passenger = await registerPassenger();

    for (let attempt = 0; attempt < 9; attempt += 1) {
      const failed = await changePassword(passenger.token, WRONG_PASSWORD);
      expect(failed.status).toBe(401);
    }

    const changed = await changePassword(passenger.token, STRONG_PASSWORD);

    expect(changed.status).toBe(200);
    expect(changed.body).toMatchObject({
      success: true,
      message: "Password changed successfully",
      data: {
        passwordChanged: true,
        currentSessionKept: true,
        accessTokensInvalidated: true,
      },
    });

    const refreshedToken = await loginPassenger(passenger.email, NEXT_PASSWORD);

    // The successful change was decremented, so this is still only the 10th
    // failed attempt and must be allowed through to the controller.
    const tenth = await changePassword(refreshedToken, STRONG_PASSWORD);
    expect(tenth.status).toBe(401);

    const eleventh = await changePassword(refreshedToken, STRONG_PASSWORD);
    expect(eleventh.status).toBe(429);
    expect(eleventh.body.message).toBe(RATE_LIMIT_MESSAGE);
  });

  it("isolates the counter per passenger", async () => {
    const blockedPassenger = await registerPassenger();
    const blocked = await exhaustFailedAttempts(blockedPassenger);
    expect(blocked.status).toBe(429);

    const otherPassenger = await registerPassenger();
    const other = await changePassword(otherPassenger.token, WRONG_PASSWORD);

    expect(other.status).toBe(401);
    expect(other.body.message).toBe("Current password is incorrect");

    const success = await changePassword(otherPassenger.token, STRONG_PASSWORD);
    expect(success.status).toBe(200);
  });

  it("leaves unauthenticated requests on the existing 401 response", async () => {
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const result = await api("/api/passengers/me/change-password", {
        method: "POST",
        body: {
          currentPassword: WRONG_PASSWORD,
          newPassword: NEXT_PASSWORD,
        },
      });

      expect(result.status).toBe(401);
      expect(result.body.success).toBe(false);
    }
  });

  it("leaves invalid-origin requests on the existing 403 response", async () => {
    const passenger = await registerPassenger();

    for (let attempt = 0; attempt < 12; attempt += 1) {
      const result = await changePassword(passenger.token, WRONG_PASSWORD, {
        origin: "https://not-trusted.example",
      });

      expect(result.status).toBe(403);
      expect(result.body.message).toBe("Request origin is not allowed");
    }
  });

  it("enforces the limit atomically when requests arrive concurrently", async () => {
    const passenger = await registerPassenger();

    const results = await Promise.all(
      Array.from({ length: 12 }, () =>
        changePassword(passenger.token, WRONG_PASSWORD)
      )
    );
    const statuses = results.map((result) => result.status);

    expect(statuses.filter((status) => status === 401)).toHaveLength(10);
    expect(statuses.filter((status) => status === 429)).toHaveLength(2);

    const row = await attemptRow(passenger.id);

    expect(Number(row.totalHits)).toBe(12);
    expect(new Date(row.resetTime).getTime()).toBeGreaterThan(Date.now());
  });

  it("expires the window automatically", async () => {
    const passenger = await registerPassenger();

    const blocked = await exhaustFailedAttempts(passenger);
    expect(blocked.status).toBe(429);

    await forceExpiredWindow(passenger.id);

    const afterExpiry = await changePassword(passenger.token, WRONG_PASSWORD);
    expect(afterExpiry.status).toBe(401);

    const row = await attemptRow(passenger.id);

    expect(Number(row.totalHits)).toBe(1);
    expect(new Date(row.resetTime).getTime()).toBeGreaterThan(Date.now());
  });
});
