import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
  inject,
} from "vitest";
import dotenv from "dotenv";
import jwt from "jsonwebtoken";
import { assertTestDatabaseIdentity } from "./support/database-safety.js";
import { createGuardedTestPrisma } from "./support/test-prisma.js";
import { getAuthConfig } from "../src/utils/authConfig.js";
import {
  LegacyAccessTokenFormatError,
  signAccessToken,
  verifyAccessToken,
} from "../src/utils/passengerTokens.js";

dotenv.config({ quiet: true });

const PASSENGER_DOMAIN = "@phase6-step2.test";
const GENERIC_AUTH_MESSAGE = "Invalid or expired access token";
const STRONG_PASSWORD = "StrongPassword123!";

let BASE_URL;
let prisma;
let servicePrisma;
let validAccessToken;
let passengerId;
let sessionId;
let tokenVersion;

function signRaw(claims, options = {}) {
  const config = getAuthConfig();

  return jwt.sign(claims, config.accessSecret, {
    algorithm: "HS256",
    issuer: config.accessIssuer,
    audience: config.accessAudience,
    expiresIn: "5m",
    ...options,
  });
}

function currentClaims(overrides = {}) {
  return {
    sub: String(passengerId),
    sid: sessionId,
    ver: tokenVersion,
    type: "access",
    ...overrides,
  };
}

async function getMe(token) {
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  const response = await fetch(`${BASE_URL}/api/passengers/me`, {
    method: "GET",
    headers,
  });

  return { response, body: await response.json() };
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

  const response = await fetch(`${BASE_URL}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      fullName: "Token Compatibility Passenger",
      email: `phase6-step2${PASSENGER_DOMAIN}`,
      phone: "+919900000111",
      password: STRONG_PASSWORD,
    }),
  });
  const body = await response.json();

  expect(response.status).toBe(201);

  validAccessToken = body.data.accessToken;
  passengerId = body.data.passenger.id;

  const session = await prisma.passengerSession.findFirst({
    where: { passengerId },
    orderBy: { id: "desc" },
  });
  const passenger = await prisma.passenger.findUnique({
    where: { id: passengerId },
  });

  expect(session).not.toBeNull();
  expect(passenger).not.toBeNull();

  sessionId = session.id;
  tokenVersion = passenger.tokenVersion;
});

afterAll(async () => {
  await cleanupFixtures();
  await servicePrisma?.$disconnect().catch(() => {});
  await prisma?.$disconnect();
});

describe("Step 2 - established access token format", () => {
  it("signs every current access token with sid and ver", () => {
    const decoded = jwt.decode(validAccessToken);

    expect(decoded).toMatchObject({
      sub: String(passengerId),
      sid: sessionId,
      ver: tokenVersion,
      type: "access",
    });
  });

  it("verifies a current access token into its session-bound claims", () => {
    expect(verifyAccessToken(validAccessToken)).toEqual({
      passengerId,
      sessionId,
      tokenVersion,
    });
  });

  it("accepts a current access token end to end", async () => {
    const result = await getMe(validAccessToken);

    expect(result.response.status).toBe(200);
    expect(result.body.data.id).toBe(passengerId);
  });

  it("signs a service token with the same mandatory claim set", () => {
    const token = signAccessToken({ passengerId, sessionId, tokenVersion });

    expect(verifyAccessToken(token)).toEqual({
      passengerId,
      sessionId,
      tokenVersion,
    });
  });
});

describe("Step 2 - legacy token rejection", () => {
  it("rejects tokens missing sid, ver or both as a retired format", () => {
    const legacyWithoutSid = signRaw({
      sub: String(passengerId),
      ver: tokenVersion,
      type: "access",
    });
    const legacyWithoutVer = signRaw({
      sub: String(passengerId),
      sid: sessionId,
      type: "access",
    });
    const legacyWithoutBoth = signRaw({
      sub: String(passengerId),
      type: "access",
    });

    for (const token of [
      legacyWithoutSid,
      legacyWithoutVer,
      legacyWithoutBoth,
    ]) {
      expect(() => verifyAccessToken(token)).toThrow(
        LegacyAccessTokenFormatError
      );
    }
  });

  it("does not accept a legacy token through the API", async () => {
    const legacy = signRaw({
      sub: String(passengerId),
      type: "access",
    });

    const result = await getMe(legacy);

    expect(result.response.status).toBe(401);
    expect(result.body.success).toBe(false);
  });

  it("keeps legacy-token rejection generic and detail-free", async () => {
    const legacy = signRaw({
      sub: String(passengerId),
      type: "access",
    });

    const result = await getMe(legacy);

    expect(result.body).toEqual({
      success: false,
      message: GENERIC_AUTH_MESSAGE,
    });
    expect(result.body.message).not.toMatch(
      /sid|ver|legacy|claim|format|signature/i
    );
    expect(result.response.headers.get("www-authenticate")).toBe("Bearer");
  });

  it("does not bypass the live-session check with a signed unknown session", async () => {
    const unknownSession = signRaw({
      sub: String(passengerId),
      sid: sessionId + 999999,
      ver: tokenVersion,
      type: "access",
    });

    // The format is current, so token verification alone accepts it.
    expect(() => verifyAccessToken(unknownSession)).not.toThrow();

    // The middleware still requires a matching live session row.
    const result = await getMe(unknownSession);

    expect(result.response.status).toBe(401);
    // A validly signed token whose session row is absent is rejected by the
    // session check with a different generic message. Neither message reveals
    // token details.
    expect(result.body).toEqual({
      success: false,
      message: "Invalid or inactive account",
    });
  });
});

describe("Step 2 - malformed, expired and forged tokens", () => {
  it("rejects a malformed token", () => {
    expect(() => verifyAccessToken("not-a-real-token")).toThrow();
  });

  it("returns a generic 401 for a malformed token", async () => {
    const result = await getMe("not-a-real-token");

    expect(result.response.status).toBe(401);
    expect(result.body).toEqual({
      success: false,
      message: GENERIC_AUTH_MESSAGE,
    });
  });

  it("rejects an expired token", () => {
    const expired = signRaw(currentClaims(), { expiresIn: -1 });

    expect(() => verifyAccessToken(expired)).toThrow();
  });

  it("returns a generic 401 for an expired token", async () => {
    const expired = signRaw(currentClaims(), { expiresIn: -1 });
    const result = await getMe(expired);

    expect(result.response.status).toBe(401);
    expect(result.body).toEqual({
      success: false,
      message: GENERIC_AUTH_MESSAGE,
    });
  });

  it("rejects a token signed with the wrong secret", () => {
    const config = getAuthConfig();
    const forged = jwt.sign(currentClaims(), "wrong-secret", {
      algorithm: "HS256",
      issuer: config.accessIssuer,
      audience: config.accessAudience,
      expiresIn: "5m",
    });

    expect(() => verifyAccessToken(forged)).toThrow();
  });

  it("returns a generic 401 for a token signed with the wrong secret", async () => {
    const config = getAuthConfig();
    const forged = jwt.sign(currentClaims(), "wrong-secret", {
      algorithm: "HS256",
      issuer: config.accessIssuer,
      audience: config.accessAudience,
      expiresIn: "5m",
    });
    const result = await getMe(forged);

    expect(result.response.status).toBe(401);
    expect(result.body).toEqual({
      success: false,
      message: GENERIC_AUTH_MESSAGE,
    });
  });

  it("rejects a token with a non-access type", () => {
    const wrongType = signRaw(currentClaims({ type: "refresh" }));

    expect(() => verifyAccessToken(wrongType)).toThrow();
  });

  it("rejects a token with the wrong audience", () => {
    const wrongAudience = signRaw(currentClaims(), {
      audience: "some-other-audience",
    });

    expect(() => verifyAccessToken(wrongAudience)).toThrow();
  });

  it("rejects a token with the wrong issuer", () => {
    const wrongIssuer = signRaw(currentClaims(), {
      issuer: "some-other-issuer",
    });

    expect(() => verifyAccessToken(wrongIssuer)).toThrow();
  });
});
