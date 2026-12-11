import bcrypt from "bcryptjs";
import { prisma } from "../config/database.js";
import { getAuthConfig } from "../utils/authConfig.js";
import {
  normalizeFullName,
  normalizePhone,
  validatePassword,
} from "../utils/authValidation.js";
import { mapPassenger } from "./auth.service.js";

const RESTRICTED_PROFILE_FIELDS = new Set([
  "id",
  "email",
  "password",
  "passwordHash",
  "isActive",
  "emailVerifiedAt",
  "phoneVerifiedAt",
  "createdAt",
  "updatedAt",
  "role",
  "roles",
  "privileges",
  "sessionId",
]);

const passportSelect = {
  id: true,
  fullName: true,
  email: true,
  phone: true,
  isActive: true,
  emailVerifiedAt: true,
  phoneVerifiedAt: true,
  createdAt: true,
  updatedAt: true,
};

function createProfileError(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

export async function updatePassengerProfile(passengerId, payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw createProfileError("A profile update body is required");
  }

  const restricted = Object.keys(payload).filter((key) =>
    RESTRICTED_PROFILE_FIELDS.has(key)
  );

  if (restricted.length > 0) {
    throw createProfileError(
      `These profile fields cannot be changed: ${restricted.join(", ")}`
    );
  }

  const data = {};

  if (Object.hasOwn(payload, "fullName")) {
    data.fullName = normalizeFullName(payload.fullName);
  }

  if (Object.hasOwn(payload, "phone")) {
    data.phone = normalizePhone(payload.phone);
  }

  if (Object.keys(data).length === 0) {
    throw createProfileError(
      "Provide at least one updatable field: fullName or phone"
    );
  }

  try {
    const passenger = await prisma.passenger.update({
      where: { id: passengerId },
      data,
      select: passportSelect,
    });

    return mapPassenger(passenger);
  } catch (error) {
    if (error?.code === "P2002") {
      throw createProfileError(
        "Phone number is already registered",
        409
      );
    }

    if (error?.code === "P2025") {
      throw createProfileError("Passenger not found", 404);
    }

    throw error;
  }
}

export async function changePassengerPassword({
  passengerId,
  currentSessionId,
  currentPassword,
  newPassword,
}) {
  if (typeof currentPassword !== "string" || !currentPassword) {
    throw createProfileError("currentPassword is required");
  }

  validatePassword(newPassword, "newPassword");

  if (currentPassword === newPassword) {
    throw createProfileError(
      "New password must be different from the current password"
    );
  }

  const passenger = await prisma.passenger.findUnique({
    where: { id: passengerId },
    select: {
      id: true,
      isActive: true,
      passwordHash: true,
    },
  });

  if (!passenger) {
    throw createProfileError("Passenger not found", 404);
  }

  const matches = await bcrypt.compare(
    currentPassword,
    passenger.passwordHash
  );

  if (!matches) {
    throw createProfileError("Current password is incorrect", 401);
  }

  const config = getAuthConfig();
  const passwordHash = await bcrypt.hash(
    newPassword,
    config.passwordHashCost
  );

  const result = await prisma.$transaction(async (tx) => {
    await tx.passenger.update({
      where: { id: passengerId },
      data: {
        passwordHash,
        tokenVersion: { increment: 1 },
      },
    });

    const revoked = await tx.passengerSession.updateMany({
      where: {
        passengerId,
        revokedAt: null,
        ...(Number.isSafeInteger(currentSessionId) &&
        currentSessionId > 0
          ? { id: { not: currentSessionId } }
          : {}),
      },
      data: { revokedAt: new Date() },
    });

    return { revokedSessions: revoked.count };
  });

  return {
    passwordChanged: true,
    currentSessionKept: true,
    accessTokensInvalidated: true,
    sessionsRevoked: result.revokedSessions,
  };
}
