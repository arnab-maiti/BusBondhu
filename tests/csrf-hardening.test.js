import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
  inject,
} from "vitest";
import dotenv from "dotenv";
import { getAuthConfig } from "../src/utils/authConfig.js";
import { assertTestDatabaseIdentity } from "./support/database-safety.js";
import { createGuardedTestPrisma } from "./support/test-prisma.js";

dotenv.config({ quiet: true });

const PASSENGER_DOMAIN = "@phase6-step5.test";
const STRONG_PASSWORD = "StrongPassword123!";
const CSRF_MESSAGE = "Request origin is not allowed";

let BASE_URL;
let prisma;
let trustedOrigin;
let cookieName;
let sequence = 0;

function nextIdentity() {
  sequence += 1;

  return {
    email: `step5.${sequence}${PASSENGER_DOMAIN}`,
    phone: `+91992000${String(sequence).padStart(4, "0")}`,
  };
}

function refreshCookie(headers) {
  for (const header of headers.getSetCookie()) {
    const [pair] = header.split(";");
    const separator = pair.indexOf("=");

    if (separator === -1) {
      continue;
    }

    if (pair.slice(0, separator).trim() !== cookieName) {
      continue;
    }

    const value = pair.slice(separator + 1).trim();

    return value === "" || /max-age=0/i.test(header) ? null : value;
  }

  return null;
}

async function api(
  path,
  { method = "POST", token, body, headers = {}, cookie } = {}
) {
  const resolvedHeaders = { ...headers };

  if (token) {
    resolvedHeaders.Authorization = `Bearer ${token}`;
  }

  if (body !== undefined) {
    resolvedHeaders["Content-Type"] = "application/json";
  }

  if (cookie) {
    resolvedHeaders.Cookie = `${cookieName}=${cookie}`;
  }

  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: resolvedHeaders,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = await response.json();

  return { status: response.status, body: payload, headers: response.headers };
}

async function registerPassenger() {
  const identity = nextIdentity();
  const result = await api("/api/auth/register", {
    body: {
      fullName: "Step Five Passenger",
      email: identity.email,
      phone: identity.phone,
      password: STRONG_PASSWORD,
    },
    headers: { Origin: trustedOrigin },
  });

  expect(result.status).toBe(201);

  return {
    id: result.body.data.passenger.id,
    email: identity.email,
    accessToken: result.body.data.accessToken,
    refresh: refreshCookie(result.headers),
  };
}

// A successful refresh consumes the cookie, so each allowed case uses a fresh
// passenger. Rejected cases are safe to repeat because nothing is mutated.
async function expectRefreshAllowed(headers) {
  const passenger = await registerPassenger();
  const result = await api("/api/auth/refresh", {
    cookie: passenger.refresh,
    headers,
  });

  expect(result.status).toBe(200);

  return result;
}

async function expectRefreshBlocked(headers, cookie) {
  const result = await api("/api/auth/refresh", { cookie, headers });

  expect(result.status).toBe(403);
  expect(result.body).toEqual({ success: false, message: CSRF_MESSAGE });

  return result;
}

async function cleanupFixtures() {
  if (!prisma) {
    return;
  }

  await prisma.passenger.deleteMany({
    where: { email: { endsWith: PASSENGER_DOMAIN } },
  });
}

beforeAll(async () => {
  BASE_URL = inject("apiBaseUrl");
  prisma = await createGuardedTestPrisma();
  await assertTestDatabaseIdentity(prisma);

  const config = getAuthConfig();
  trustedOrigin = config.frontendOrigins[0];
  cookieName = config.cookie.name;

  expect(trustedOrigin).toBeTruthy();
  await cleanupFixtures();
});

afterAll(async () => {
  await cleanupFixtures();
  await prisma?.$disconnect();
});

describe("Step 5 - cookie-aware CSRF hardening", () => {
  it("accepts a trusted Origin on a cookie-authenticated refresh", async () => {
    const passenger = await registerPassenger();

    const refreshed = await api("/api/auth/refresh", {
      cookie: passenger.refresh,
      headers: { Origin: trustedOrigin },
    });

    expect(refreshed.status).toBe(200);
    const rotated = refreshCookie(refreshed.headers);
    expect(rotated).toBeTruthy();
    expect(rotated).not.toBe(passenger.refresh);

    const reused = await api("/api/auth/refresh", {
      cookie: passenger.refresh,
      headers: { Origin: trustedOrigin },
    });
    expect(reused.status).toBe(401);
  });

  it("accepts a trusted Referer with a path and query", async () => {
    const passenger = await registerPassenger();

    const logout = await api("/api/auth/logout", {
      cookie: passenger.refresh,
      headers: { Referer: `${trustedOrigin}/dashboard?tab=1` },
    });

    expect(logout.status).toBe(200);

    const afterLogout = await api("/api/auth/refresh", {
      cookie: passenger.refresh,
      headers: { Origin: trustedOrigin },
    });
    expect(afterLogout.status).toBe(401);
  });

  it("rejects missing Origin and Referer on a cookie refresh without rotating it", async () => {
    const passenger = await registerPassenger();

    const blocked = await expectRefreshBlocked({}, passenger.refresh);

    expect(
      blocked.headers
        .getSetCookie()
        .some((header) => header.startsWith(`${cookieName}=`))
    ).toBe(false);

    const retry = await api("/api/auth/refresh", {
      cookie: passenger.refresh,
      headers: { Origin: trustedOrigin },
    });
    expect(retry.status).toBe(200);
  });

  it("rejects missing Origin and Referer on cookie logout without revoking the session", async () => {
    const passenger = await registerPassenger();

    const blocked = await api("/api/auth/logout", {
      cookie: passenger.refresh,
    });

    expect(blocked.status).toBe(403);
    expect(blocked.body).toEqual({ success: false, message: CSRF_MESSAGE });

    const stillValid = await api("/api/auth/refresh", {
      cookie: passenger.refresh,
      headers: { Origin: trustedOrigin },
    });
    expect(stillValid.status).toBe(200);
  });

  it("rejects a cookie-bearing register request with no Origin", async () => {
    const passenger = await registerPassenger();
    const identity = nextIdentity();

    const blocked = await api("/api/auth/register", {
      cookie: passenger.refresh,
      body: {
        fullName: "Step Five Should Not Exist",
        email: identity.email,
        phone: identity.phone,
        password: STRONG_PASSWORD,
      },
    });

    expect(blocked.status).toBe(403);
    expect(blocked.body.message).toBe(CSRF_MESSAGE);

    const stored = await prisma.passenger.findUnique({
      where: { email: identity.email },
    });
    expect(stored).toBeNull();
  });

  it("rejects untrusted, conflicting, malformed and unsupported origins", async () => {
    const passenger = await registerPassenger();

    const blockedHeaders = [
      { Origin: "https://evil.example" },
      { Referer: "https://evil.example/app" },
      { Origin: trustedOrigin, Referer: "https://evil.example/app" },
      { Origin: "https://evil.example", Referer: `${trustedOrigin}/app` },
      { Origin: "not a url" },
      { Referer: "not a url" },
      { Origin: "null" },
      { Origin: "file:///etc/passwd" },
      {
        Origin: trustedOrigin.replace("://", "://user:pass@"),
      },
    ];

    for (const headers of blockedHeaders) {
      await expectRefreshBlocked(headers, passenger.refresh);
    }

    const untouched = await api("/api/auth/refresh", {
      cookie: passenger.refresh,
      headers: { Origin: trustedOrigin },
    });
    expect(untouched.status).toBe(200);
  });

  it("canonicalizes trusted origins while keeping host and port exact", async () => {
    const parsed = new URL(trustedOrigin);
    const nextPort = parsed.port
      ? String(Number(parsed.port) + 1)
      : "5174";
    const allowedHeaders = [
      { Origin: `${trustedOrigin}/app?x=1` },
      { Origin: trustedOrigin.toUpperCase() },
      { Referer: `${trustedOrigin}/deep/path?a=b#c` },
    ];

    for (const headers of allowedHeaders) {
      await expectRefreshAllowed(headers);
    }

    const passenger = await registerPassenger();
    await expectRefreshBlocked(
      { Origin: `${parsed.protocol}//${parsed.hostname}:${nextPort}` },
      passenger.refresh
    );
    await expectRefreshBlocked(
      { Origin: `${parsed.protocol}//evil.${parsed.hostname}` },
      passenger.refresh
    );
  });

  it("preserves bearer-only API clients and unauthenticated requests", async () => {
    const passenger = await registerPassenger();

    const updated = await api("/api/passengers/me", {
      method: "PATCH",
      token: passenger.accessToken,
      body: { fullName: "Step Five API Client" },
    });

    expect(updated.status).toBe(200);
    const stored = await prisma.passenger.findUnique({
      where: { id: passenger.id },
      select: { fullName: true },
    });
    expect(stored.fullName).toBe("Step Five API Client");

    const rejected = await api("/api/passengers/me", {
      method: "PATCH",
      token: passenger.accessToken,
      headers: { Origin: "https://evil.example" },
      body: { fullName: "Should Not Be Stored" },
    });
    expect(rejected.status).toBe(403);

    const login = await api("/api/auth/login", {
      body: { email: passenger.email, password: STRONG_PASSWORD },
    });
    expect(login.status).toBe(200);
  });

  it("leaves the Razorpay webhook outside the origin check", async () => {
    const webhook = await api("/api/payments/webhook", {
      body: { event: "step5_probe" },
      headers: { "x-razorpay-signature": "not-a-valid-signature" },
    });

    expect(webhook.status).not.toBe(403);
    expect(webhook.body.message).not.toBe(CSRF_MESSAGE);
  });
});
