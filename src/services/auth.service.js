import bcrypt from "bcryptjs";
import { prisma } from "../config/database.js";
import { getAuthConfig } from "../utils/authConfig.js";
import {
  normalizeEmail,
  normalizeFullName,
  normalizePhone,
  validateOpaqueToken,
  validatePassword,
} from "../utils/authValidation.js";
import {
  generateOpaqueToken,
  hashOpaqueToken,
  signAccessToken,
} from "../utils/passengerTokens.js";
import { sendPasswordResetEmail, isEmailDeliveryConfigured } from "./email.service.js";

const REFRESH_TOKEN_PREFIX = "bbr_";
const RESET_TOKEN_PREFIX = "bbrp_";
// A rotation chain can grow long under a sliding 30-day refresh TTL. Bounding
// the walk keeps a single request predictable; exceeding it falls back to the
// conservative all-session revocation rather than silently under-revoking.
const MAX_FAMILY_WALK = 1000;
// Revoked rows are intentionally retained until their token can no longer be
// presented. Expired rows older than this window are safe to clean up.
const CLEANUP_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const DUMMY_PASSWORD_HASH = bcrypt.hashSync(
  "invalid-password-placeholder",
  10
);

const passportSelect = {
  id: true,
  fullName: true,
  email: true,
  phone: true,
  isActive: true,
  emailVerifiedAt: true,
  phoneVerifiedAt: true,
  tokenVersion: true,
  createdAt: true,
  updatedAt: true,
};

function createAuthError(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function isTestEnvironment() {
  return process.env.NODE_ENV === "test";
}

function isUniqueConstraintError(error) {
  return error?.code === "P2002";
}

function mapPassenger(passenger) {
  return {
    id: passenger.id,
    fullName: passenger.fullName,
    email: passenger.email,
    phone: passenger.phone,
    isActive: passenger.isActive,
    emailVerified: Boolean(passenger.emailVerifiedAt),
    phoneVerified: Boolean(passenger.phoneVerifiedAt),
    emailVerifiedAt: passenger.emailVerifiedAt,
    phoneVerifiedAt: passenger.phoneVerifiedAt,
    createdAt: passenger.createdAt,
    updatedAt: passenger.updatedAt,
  };
}

function buildSessionData(config, expiresAt) {
  const refreshToken = generateOpaqueToken(REFRESH_TOKEN_PREFIX);

  return {
    refreshToken,
    refreshTokenHash: hashOpaqueToken(refreshToken),
    expiresAt: expiresAt ?? new Date(Date.now() + config.refreshTokenTtlMs),
  };
}

async function createSession(tx, passengerId, config, expiresAt) {
  const data = buildSessionData(config, expiresAt);
  const session = await tx.passengerSession.create({
    data: {
      passengerId,
      refreshTokenHash: data.refreshTokenHash,
      expiresAt: data.expiresAt,
    },
    select: {
      id: true,
      expiresAt: true,
    },
  });

  return {
    session,
    refreshToken: data.refreshToken,
  };
}

function buildAuthResponse(passenger, session, refreshToken) {
  const config = getAuthConfig();

  return {
    passenger: mapPassenger(passenger),
    accessToken: signAccessToken({
      passengerId: passenger.id,
      sessionId: session.id,
      tokenVersion: passenger.tokenVersion ?? 0,
    }),
    // Internal only. Controllers move this into an HttpOnly cookie and never
    // include it in the JSON response.
    refreshToken,
    tokenType: "Bearer",
    accessTokenExpiresIn: config.accessTokenTtl,
    refreshTokenExpiresAt: session.expiresAt,
  };
}

// The hash is unique, so this read only resolves the owner. It deliberately
// does not lock: the authoritative locked read happens inside the transaction
// after the passenger row lock has been acquired.
async function findSessionOwnerId(tokenHash) {
  const rows = await prisma.$queryRaw`
    SELECT "passengerId"
    FROM "PassengerSession"
    WHERE "refreshTokenHash" = ${tokenHash}
    LIMIT 1
  `;

  return rows.length > 0 ? rows[0].passengerId : null;
}

// Every session-mutating path locks the passenger row first. That gives all
// refreshes and logouts for one passenger a single ordering and prevents a
// rotation from interleaving with a family revocation.
async function lockPassenger(tx, passengerId) {
  await tx.$queryRaw`
    SELECT "id"
    FROM "Passenger"
    WHERE "id" = ${passengerId}
    FOR UPDATE
  `;
}

// Forward closure over replacedBySessionId: the presented session plus every
// successor it rotated into. Ancestors are already revoked by prior rotations.
async function collectFamilyIds(tx, passengerId, startSession) {
  const ids = [startSession.id];
  const seen = new Set(ids);
  let frontier = [startSession];

  while (frontier.length > 0 && ids.length < MAX_FAMILY_WALK) {
    const successorIds = frontier
      .map((node) => node.replacedBySessionId)
      .filter((id) => Number.isSafeInteger(id) && id > 0);

    if (successorIds.length === 0) {
      break;
    }

    const successors = await tx.passengerSession.findMany({
      where: { passengerId, id: { in: successorIds } },
      select: { id: true, replacedBySessionId: true },
      orderBy: { id: "asc" },
    });

    const fresh = successors.filter((row) => !seen.has(row.id));

    if (fresh.length === 0) {
      break;
    }

    for (const row of fresh) {
      seen.add(row.id);
      ids.push(row.id);
    }

    frontier = fresh;
  }

  return { ids, truncated: ids.length >= MAX_FAMILY_WALK };
}

// Walk backwards to the original session of the chain so the absolute family
// lifetime is measured from the family root, not from the current token.
async function findFamilyRoot(tx, passengerId, startSession) {
  let current = startSession;
  const seen = new Set([current.id]);
  let steps = 0;

  while (steps < MAX_FAMILY_WALK) {
    const predecessor = await tx.passengerSession.findFirst({
      where: { passengerId, replacedBySessionId: current.id },
      select: { id: true, createdAt: true, replacedBySessionId: true },
      orderBy: { id: "asc" },
    });

    if (!predecessor || seen.has(predecessor.id)) {
      break;
    }

    seen.add(predecessor.id);
    current = predecessor;
    steps += 1;
  }

  return { root: current, truncated: steps >= MAX_FAMILY_WALK };
}

async function revokeAllSessions(tx, passengerId, revokedAt) {
  return tx.passengerSession.updateMany({
    where: {
      passengerId,
      revokedAt: null,
    },
    data: {
      revokedAt,
    },
  });
}

// Scope the response to one rotation family. If the chain cannot be walked in
// full, fall back to the conservative all-session revocation so a long legacy
// chain never leads to under-revocation.
async function revokeFamily(tx, passengerId, session, now) {
  const { ids, truncated } = await collectFamilyIds(tx, passengerId, session);

  if (truncated) {
    await revokeAllSessions(tx, passengerId, now);
    await tx.passenger.update({
      where: { id: passengerId },
      data: { tokenVersion: { increment: 1 } },
    });
    return { scoped: false, revokedIds: [] };
  }

  await tx.passengerSession.updateMany({
    where: {
      passengerId,
      id: { in: ids },
      revokedAt: null,
    },
    data: { revokedAt: now },
  });

  return { scoped: true, revokedIds: ids };
}

export async function registerPassenger({
  fullName,
  email,
  phone,
  password,
}) {
  const normalizedName = normalizeFullName(fullName);
  const normalizedEmail = normalizeEmail(email);
  const normalizedPhone = normalizePhone(phone);
  validatePassword(password);

  const config = getAuthConfig();
  const passwordHash = await bcrypt.hash(
    password,
    config.passwordHashCost
  );

  try {
    return await prisma.$transaction(async (tx) => {
      const passenger = await tx.passenger.create({
        data: {
          fullName: normalizedName,
          email: normalizedEmail,
          phone: normalizedPhone,
          passwordHash,
        },
        select: passportSelect,
      });

      const created = await createSession(tx, passenger.id, config);

      return buildAuthResponse(
        passenger,
        created.session,
        created.refreshToken
      );
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      throw createAuthError(
        "Email or phone is already registered",
        409
      );
    }

    throw error;
  }
}

export async function loginPassenger({ email, password }) {
  const normalizedEmail = normalizeEmail(email);

  if (typeof password !== "string" || !password) {
    throw createAuthError("Invalid email or password", 401);
  }

  const config = getAuthConfig();
  const passenger = await prisma.passenger.findUnique({
    where: { email: normalizedEmail },
    select: {
      ...passportSelect,
      passwordHash: true,
    },
  });

  const passwordMatches = await bcrypt.compare(
    password,
    passenger?.passwordHash ?? DUMMY_PASSWORD_HASH
  );

  if (!passenger || !passwordMatches) {
    throw createAuthError("Invalid email or password", 401);
  }

  if (!passenger.isActive) {
    throw createAuthError("Account is inactive", 403);
  }

  return prisma.$transaction(async (tx) => {
    const created = await createSession(tx, passenger.id, config);

    return buildAuthResponse(
      passenger,
      created.session,
      created.refreshToken
    );
  });
}

export async function refreshSession(refreshToken) {
  let token;

  try {
    token = validateOpaqueToken(refreshToken, "refreshToken");
  } catch {
    throw createAuthError("Invalid refresh token", 401);
  }

  const config = getAuthConfig();
  const tokenHash = hashOpaqueToken(token);
  const now = new Date();

  const passengerId = await findSessionOwnerId(tokenHash);

  if (passengerId === null || passengerId === undefined) {
    throw createAuthError("Invalid refresh token", 401);
  }

  const outcome = await prisma.$transaction(
    async (tx) => {
      await lockPassenger(tx, passengerId);

      const locked = await tx.$queryRaw`
        SELECT "id"
        FROM "PassengerSession"
        WHERE "refreshTokenHash" = ${tokenHash}
        FOR UPDATE
      `;

      if (locked.length === 0) {
        return { outcome: "INVALID" };
      }

      const session = await tx.passengerSession.findUnique({
        where: { id: locked[0].id },
        select: {
          id: true,
          passengerId: true,
          revokedAt: true,
          expiresAt: true,
          createdAt: true,
          replacedBySessionId: true,
          passenger: {
            select: passportSelect,
          },
        },
      });

      if (!session) {
        return { outcome: "INVALID" };
      }

      if (session.revokedAt) {
        // A reused token indicates a compromised family. Revoke only that
        // family; an unrelated login session stays valid.
        await revokeFamily(tx, session.passengerId, session, now);
        return { outcome: "REUSE" };
      }

      if (session.expiresAt.getTime() <= now.getTime()) {
        await tx.passengerSession.update({
          where: { id: session.id },
          data: { revokedAt: now },
        });

        return { outcome: "EXPIRED" };
      }

      if (!session.passenger.isActive) {
        await revokeAllSessions(tx, session.passengerId, now);
        await tx.passenger.update({
          where: { id: session.passengerId },
          data: { tokenVersion: { increment: 1 } },
        });
        return { outcome: "INACTIVE" };
      }

      const familyRoot = await findFamilyRoot(
        tx,
        session.passengerId,
        session
      );
      // If a legacy chain is longer than the walk limit, measure the cap from
      // this session rather than extending it indefinitely or logging the user
      // out without a real reuse signal.
      const rootCreatedAt = familyRoot.truncated
        ? session.createdAt
        : familyRoot.root.createdAt;
      const familyExpiresAt = new Date(
        rootCreatedAt.getTime() + config.refreshFamilyMaxTtlMs
      );

      if (familyExpiresAt.getTime() <= now.getTime()) {
        await revokeFamily(tx, session.passengerId, session, now);
        return { outcome: "FAMILY_EXPIRED" };
      }

      const slidingExpiresAt = new Date(
        now.getTime() + config.refreshTokenTtlMs
      );
      const nextExpiresAt =
        slidingExpiresAt.getTime() < familyExpiresAt.getTime()
          ? slidingExpiresAt
          : familyExpiresAt;

      const created = await createSession(
        tx,
        session.passengerId,
        config,
        nextExpiresAt
      );

      await tx.passengerSession.update({
        where: { id: session.id },
        data: {
          revokedAt: now,
          replacedBySessionId: created.session.id,
        },
      });

      return {
        outcome: "OK",
        response: buildAuthResponse(
          session.passenger,
          created.session,
          created.refreshToken
        ),
      };
    },
    { timeout: 10_000 }
  );

  if (outcome.outcome === "INVALID") {
    throw createAuthError("Invalid refresh token", 401);
  }

  if (outcome.outcome === "REUSE") {
    throw createAuthError(
      "Refresh token has been revoked",
      401
    );
  }

  if (outcome.outcome === "EXPIRED") {
    throw createAuthError("Refresh token has expired", 401);
  }

  if (outcome.outcome === "FAMILY_EXPIRED") {
    throw createAuthError("Refresh token has expired", 401);
  }

  if (outcome.outcome === "INACTIVE") {
    throw createAuthError("Account is inactive", 403);
  }

  return outcome.response;
}

export async function logoutPassenger(refreshToken) {
  if (typeof refreshToken !== "string" || !refreshToken.trim()) {
    return { revoked: false };
  }

  const tokenHash = hashOpaqueToken(refreshToken.trim());
  const passengerId = await findSessionOwnerId(tokenHash);

  if (passengerId === null || passengerId === undefined) {
    return { revoked: false };
  }

  const now = new Date();

  const result = await prisma.$transaction(async (tx) => {
    await lockPassenger(tx, passengerId);

    return tx.passengerSession.updateMany({
      where: {
        passengerId,
        refreshTokenHash: tokenHash,
        revokedAt: null,
      },
      data: { revokedAt: now },
    });
  });

  return { revoked: result.count > 0 };
}

export async function logoutAllSessions(passengerId) {
  const result = await prisma.$transaction(async (tx) => {
    await lockPassenger(tx, passengerId);

    const revoked = await revokeAllSessions(tx, passengerId, new Date());
    const passenger = await tx.passenger.update({
      where: { id: passengerId },
      data: { tokenVersion: { increment: 1 } },
      select: { tokenVersion: true },
    });

    return {
      revokedSessions: revoked.count,
      tokenVersion: passenger.tokenVersion,
    };
  });

  return result;
}

export async function requestPasswordReset(email) {
  const normalizedEmail = normalizeEmail(email);
  const deliveryConfigured = isEmailDeliveryConfigured();
  const passenger = await prisma.passenger.findUnique({
    where: { email: normalizedEmail },
    select: {
      id: true,
      email: true,
      fullName: true,
      isActive: true,
    },
  });

  if (!passenger || !passenger.isActive) {
    return { accepted: true, deliveryConfigured, tokenForTest: null };
  }

  const config = getAuthConfig();
  const resetToken = generateOpaqueToken(RESET_TOKEN_PREFIX);
  const tokenHash = hashOpaqueToken(resetToken);
  const expiresAt = new Date(
    Date.now() + config.passwordResetTokenTtlMs
  );
  const now = new Date();

  await prisma.$transaction(async (tx) => {
    await tx.passwordResetToken.updateMany({
      where: {
        passengerId: passenger.id,
        usedAt: null,
      },
      data: { usedAt: now },
    });

    await tx.passwordResetToken.create({
      data: {
        passengerId: passenger.id,
        tokenHash,
        expiresAt,
      },
    });
  });

  await sendPasswordResetEmail({
    to: passenger.email,
    token: resetToken,
    expiresAt,
    fullName: passenger.fullName,
  });

  return {
    accepted: true,
    deliveryConfigured,
    tokenForTest: isTestEnvironment() ? resetToken : null,
  };
}

export async function resetPassword({ token, newPassword }) {
  const resetToken = validateOpaqueToken(token, "token");
  validatePassword(newPassword, "newPassword");

  const tokenHash = hashOpaqueToken(resetToken);
  const now = new Date();

  const preliminary = await prisma.passwordResetToken.findUnique({
    where: { tokenHash },
    select: {
      id: true,
      passengerId: true,
      expiresAt: true,
      usedAt: true,
    },
  });

  if (
    !preliminary ||
    preliminary.usedAt ||
    preliminary.expiresAt.getTime() <= now.getTime()
  ) {
    throw createAuthError("Invalid or expired reset token", 400);
  }

  const config = getAuthConfig();
  const passwordHash = await bcrypt.hash(
    newPassword,
    config.passwordHashCost
  );

  const outcome = await prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw`
      SELECT "id"
      FROM "PasswordResetToken"
      WHERE "tokenHash" = ${tokenHash}
      FOR UPDATE
    `;

    if (locked.length === 0) {
      return "INVALID";
    }

    const stored = await tx.passwordResetToken.findUnique({
      where: { id: locked[0].id },
      select: {
        id: true,
        passengerId: true,
        expiresAt: true,
        usedAt: true,
      },
    });

    if (
      !stored ||
      stored.usedAt ||
      stored.expiresAt.getTime() <= now.getTime()
    ) {
      return "INVALID";
    }

    const consumed = await tx.passwordResetToken.updateMany({
      where: {
        id: stored.id,
        usedAt: null,
      },
      data: { usedAt: now },
    });

    if (consumed.count !== 1) {
      return "INVALID";
    }

    await tx.passenger.update({
      where: { id: stored.passengerId },
      data: {
        passwordHash,
        tokenVersion: { increment: 1 },
      },
    });

    await revokeAllSessions(tx, stored.passengerId, now);

    await tx.passwordResetToken.updateMany({
      where: {
        passengerId: stored.passengerId,
        usedAt: null,
        id: { not: stored.id },
      },
      data: { usedAt: now },
    });

    return "RESET";
  });

  if (outcome === "INVALID") {
    throw createAuthError("Invalid or expired reset token", 400);
  }

  return { reset: true };
}

export async function getPassengerProfile(passengerId) {
  const passenger = await prisma.passenger.findUnique({
    where: { id: passengerId },
    select: passportSelect,
  });

  if (!passenger) {
    throw createAuthError("Passenger not found", 404);
  }

  return mapPassenger(passenger);
}

// Retention cleanup, intended to be run from a scheduled job or the
// `npm run sessions:cleanup` script. Revoked rows are kept until their token
// can no longer be presented, so reuse detection stays reliable in that window.
export async function cleanupExpiredSessions(now = new Date(), dryRun = false) {
  const cutoff = new Date(now.getTime() - CLEANUP_RETENTION_MS);
  const where = { expiresAt: { lt: cutoff } };

  if (dryRun) {
    const eligibleSessions = await prisma.passengerSession.count({ where });

    return { deletedSessions: 0, eligibleSessions, cutoff, dryRun: true };
  }

  const result = await prisma.passengerSession.deleteMany({ where });

  return {
    deletedSessions: result.count,
    eligibleSessions: result.count,
    cutoff,
    dryRun: false,
  };
}

export { mapPassenger };
