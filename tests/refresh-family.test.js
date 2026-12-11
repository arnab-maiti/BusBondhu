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
import {
  cleanupExpiredSessions,
} from "../src/services/auth.service.js";
import { getAuthConfig } from "../src/utils/authConfig.js";

dotenv.config({ quiet: true });

const PASSENGER_DOMAIN = "@phase6-step3.test";
const REFRESH_COOKIE = "bb_refresh";
const STRONG_PASSWORD = "StrongPassword123!";
const DAY_MS = 24 * 60 * 60 * 1000;

let BASE_URL;
let prisma;
let servicePrisma;
let sequence = 0;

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
    email: `step3.${sequence}${PASSENGER_DOMAIN}`,
    phone: `+91990000${String(sequence).padStart(4, "0")}`,
  };
}

async function registerPassenger() {
  const identity = nextIdentity();
  const jar = createJar();
  const result = await api("/api/auth/register", {
    method: "POST",
    jar,
    body: {
      fullName: "Step Three Passenger",
      email: identity.email,
      phone: identity.phone,
      password: STRONG_PASSWORD,
    },
  });

  expect(result.response.status).toBe(201);

  return { ...result, jar, email: identity.email };
}

async function loginPassenger(email, password = STRONG_PASSWORD) {
  const jar = createJar();
  const result = await api("/api/auth/login", {
    method: "POST",
    jar,
    body: { email, password },
  });

  expect(result.response.status).toBe(200);

  return { ...result, jar };
}

function refresh(jar) {
  return api("/api/auth/refresh", { method: "POST", jar });
}

async function sessionsFor(passengerId) {
  return prisma.passengerSession.findMany({
    where: { passengerId },
    orderBy: { id: "asc" },
  });
}

async function setSessionTimes(sessionId, { createdAt, expiresAt }) {
  await prisma.passengerSession.update({
    where: { id: sessionId },
    data: {
      ...(createdAt ? { createdAt } : {}),
      ...(expiresAt ? { expiresAt } : {}),
    },
  });
}

async function cleanupFixtures() {
  if (prisma) {
    await prisma.passenger.deleteMany({
      where: { email: { endsWith: PASSENGER_DOMAIN } },
    });
  }
}

beforeAll(async () => {
  BASE_URL = inject("apiBaseUrl");
  prisma = await createGuardedTestPrisma();
  await assertTestDatabaseIdentity(prisma);

  const databaseModule = await import("../src/config/database.js");
  servicePrisma = databaseModule.prisma;

  await cleanupFixtures();
});

afterAll(async () => {
  await cleanupFixtures();
  await servicePrisma?.$disconnect().catch(() => {});
  await prisma?.$disconnect();
});

describe("Step 3 - normal rotation and family tracking", () => {
  it("rotates a refresh token and records the chain link", async () => {
    const registered = await registerPassenger();
    const firstRefresh = registered.jar.refresh;

    const rotated = await refresh(registered.jar);

    expect(rotated.response.status).toBe(200);
    expect(registered.jar.refresh).not.toBe(firstRefresh);
    expect(rotated.body.data).not.toHaveProperty("refreshToken");

    const sessions = await sessionsFor(registered.body.data.passenger.id);

    expect(sessions).toHaveLength(2);
    expect(sessions[0].revokedAt).not.toBeNull();
    expect(sessions[0].replacedBySessionId).toBe(sessions[1].id);
    expect(sessions[1].revokedAt).toBeNull();

    const me = await api("/api/passengers/me", {
      token: rotated.body.data.accessToken,
    });

    expect(me.response.status).toBe(200);
  });

  it("keeps rotating within one family", async () => {
    const registered = await registerPassenger();

    await refresh(registered.jar);
    const second = await refresh(registered.jar);

    expect(second.response.status).toBe(200);

    const sessions = await sessionsFor(registered.body.data.passenger.id);

    expect(sessions).toHaveLength(3);
    expect(sessions.filter((item) => item.revokedAt === null)).toHaveLength(1);
  });
});

describe("Step 3 - scoped reuse detection", () => {
  it("revokes only the affected family and preserves an unrelated session", async () => {
    const registered = await registerPassenger();
    const other = await loginPassenger(registered.email);
    const firstFamilyToken = registered.jar.refresh;

    const rotated = await refresh(registered.jar);
    expect(rotated.response.status).toBe(200);

    const reuse = await refresh({ refresh: firstFamilyToken });

    expect(reuse.response.status).toBe(401);
    expect(reuse.body.message).toBe("Refresh token has been revoked");

    const stale = await refresh(registered.jar);
    expect(stale.response.status).toBe(401);

    const sessions = await sessionsFor(registered.body.data.passenger.id);

    expect(sessions.filter((item) => item.revokedAt === null)).toHaveLength(1);

    const otherRefresh = await refresh(other.jar);
    expect(otherRefresh.response.status).toBe(200);

    const otherMe = await api("/api/passengers/me", {
      token: otherRefresh.body.data.accessToken,
    });
    expect(otherMe.response.status).toBe(200);
  });

  it("does not revoke another family when a logged-out token is replayed", async () => {
    const registered = await registerPassenger();
    const other = await loginPassenger(registered.email);
    const loggedOutToken = registered.jar.refresh;

    const logout = await api("/api/auth/logout", {
      method: "POST",
      jar: registered.jar,
    });
    expect(logout.response.status).toBe(200);

    const replay = await refresh({ refresh: loggedOutToken });
    expect(replay.response.status).toBe(401);

    const otherRefresh = await refresh(other.jar);
    expect(otherRefresh.response.status).toBe(200);
  });

  it("does not bump tokenVersion when a revoked token is reused", async () => {
    const registered = await registerPassenger();
    const other = await loginPassenger(registered.email);
    const before = await prisma.passenger.findUnique({
      where: { id: registered.body.data.passenger.id },
    });

    const changed = await api("/api/passengers/me/change-password", {
      method: "POST",
      token: registered.body.data.accessToken,
      body: {
        currentPassword: STRONG_PASSWORD,
        newPassword: "AnotherStrongPassword789!",
      },
    });
    expect(changed.response.status).toBe(200);

    const afterChange = await prisma.passenger.findUnique({
      where: { id: registered.body.data.passenger.id },
    });
    expect(afterChange.tokenVersion).toBe(before.tokenVersion + 1);

    const reuse = await refresh({ refresh: other.jar.refresh });
    expect(reuse.response.status).toBe(401);

    const afterReuse = await prisma.passenger.findUnique({
      where: { id: registered.body.data.passenger.id },
    });
    expect(afterReuse.tokenVersion).toBe(afterChange.tokenVersion);

    const kept = await refresh(registered.jar);
    expect(kept.response.status).toBe(200);
  });
});

describe("Step 3 - concurrent refresh attempts", () => {
  it("allows only one rotation when the same token is used concurrently", async () => {
    const registered = await registerPassenger();
    const sharedToken = registered.jar.refresh;

    const results = await Promise.all([
      refresh({ refresh: sharedToken }),
      refresh({ refresh: sharedToken }),
    ]);
    const statuses = results.map((item) => item.response.status).sort();

    expect(statuses).toEqual([200, 401]);

    const failed = results.find((item) => item.response.status === 401);
    expect(failed.body.message).toBe("Refresh token has been revoked");

    const sessions = await sessionsFor(registered.body.data.passenger.id);
    expect(sessions).toHaveLength(2);
    expect(sessions.every((item) => item.revokedAt !== null)).toBe(true);
  });

  it("does not cross-revoke two families refreshing concurrently", async () => {
    const registered = await registerPassenger();
    const other = await loginPassenger(registered.email);

    const [first, second] = await Promise.all([
      refresh(registered.jar),
      refresh(other.jar),
    ]);

    expect(first.response.status).toBe(200);
    expect(second.response.status).toBe(200);

    const sessions = await sessionsFor(registered.body.data.passenger.id);
    expect(sessions.filter((item) => item.revokedAt === null)).toHaveLength(2);
  });
});

describe("Step 3 - expired tokens and family lifetime", () => {
  it("refuses to issue a new token from an expired session", async () => {
    const registered = await registerPassenger();
    const staleToken = registered.jar.refresh;
    const [session] = await sessionsFor(registered.body.data.passenger.id);

    await setSessionTimes(session.id, {
      expiresAt: new Date(Date.now() - 1000),
    });

    const expired = await refresh({ refresh: staleToken });

    expect(expired.response.status).toBe(401);
    expect(expired.body.message).toBe("Refresh token has expired");

    const sessionsAfter = await sessionsFor(registered.body.data.passenger.id);
    expect(sessionsAfter).toHaveLength(1);
    expect(sessionsAfter[0].revokedAt).not.toBeNull();

    const replay = await refresh({ refresh: staleToken });
    expect(replay.response.status).toBe(401);

    const finalSessions = await sessionsFor(registered.body.data.passenger.id);
    expect(finalSessions).toHaveLength(1);
  });

  it("caps a sliding family at its absolute lifetime", async () => {
    const registered = await registerPassenger();
    const [root] = await sessionsFor(registered.body.data.passenger.id);

    await setSessionTimes(root.id, {
      createdAt: new Date(Date.now() - 95 * DAY_MS),
      expiresAt: new Date(Date.now() + 10 * DAY_MS),
    });

    const result = await refresh({ refresh: registered.jar.refresh });

    expect(result.response.status).toBe(401);
    expect(result.body.message).toBe("Refresh token has expired");

    const sessions = await sessionsFor(registered.body.data.passenger.id);
    expect(sessions).toHaveLength(1);
    expect(sessions[0].revokedAt).not.toBeNull();
  });
});

describe("Step 3 - retention cleanup", () => {
  it("dry-runs without deleting and then removes only long-expired rows", async () => {
    const registered = await registerPassenger();
    const [session] = await sessionsFor(registered.body.data.passenger.id);

    await setSessionTimes(session.id, {
      expiresAt: new Date(Date.now() - 10 * DAY_MS),
    });

    const dryRun = await cleanupExpiredSessions(new Date(), true);

    expect(dryRun.dryRun).toBe(true);
    expect(dryRun.deletedSessions).toBe(0);
    expect(dryRun.eligibleSessions).toBeGreaterThanOrEqual(1);
    expect(
      (await sessionsFor(registered.body.data.passenger.id))
    ).toHaveLength(1);

    const applied = await cleanupExpiredSessions(new Date(), false);

    expect(applied.dryRun).toBe(false);
    expect(applied.deletedSessions).toBeGreaterThanOrEqual(1);
    expect(
      (await sessionsFor(registered.body.data.passenger.id))
    ).toHaveLength(0);
  });

  it("retains revoked rows that have not expired", async () => {
    const registered = await registerPassenger();
    const [session] = await sessionsFor(registered.body.data.passenger.id);

    await setSessionTimes(session.id, {
      expiresAt: new Date(Date.now() + DAY_MS),
    });

    await api("/api/auth/logout", { method: "POST", jar: registered.jar });

    await cleanupExpiredSessions(new Date(), false);

    const sessions = await sessionsFor(registered.body.data.passenger.id);
    expect(sessions).toHaveLength(1);
    expect(sessions[0].revokedAt).not.toBeNull();
  });
});
