import { prisma } from "../config/database.js";
import { getAuthConfig } from "../utils/authConfig.js";
import { validateOpaqueToken } from "../utils/authValidation.js";
import {
  generateOpaqueToken,
  hashOpaqueToken,
} from "../utils/passengerTokens.js";
import {
  isEmailDeliveryConfigured,
  sendVerificationEmail,
} from "./email.service.js";

const VERIFICATION_TOKEN_PREFIX = "bbrv_";
const CHANNELS = new Set(["EMAIL", "PHONE"]);

function createVerificationError(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function isTestEnvironment() {
  return process.env.NODE_ENV === "test";
}

function verifiedField(channel) {
  return channel === "EMAIL" ? "emailVerifiedAt" : "phoneVerifiedAt";
}

function invalidToken() {
  return createVerificationError(
    "Invalid or expired verification token",
    400
  );
}

export async function requestVerification(passengerId, channel) {
  if (!CHANNELS.has(channel)) {
    throw createVerificationError("Unsupported verification channel", 400);
  }

  const passenger = await prisma.passenger.findUnique({
    where: { id: passengerId },
    select: {
      id: true,
      email: true,
      fullName: true,
      isActive: true,
      emailVerifiedAt: true,
      phoneVerifiedAt: true,
    },
  });

  if (!passenger) {
    throw createVerificationError("Passenger not found", 404);
  }

  if (!passenger.isActive) {
    throw createVerificationError("Account is inactive", 403);
  }

  const field = verifiedField(channel);
  const deliveryConfigured =
    channel === "EMAIL" ? isEmailDeliveryConfigured() : false;

  if (passenger[field]) {
    return {
      channel,
      alreadyVerified: true,
      deliveryConfigured,
      delivered: false,
      tokenForTest: null,
    };
  }

  const config = getAuthConfig();
  const token = generateOpaqueToken(VERIFICATION_TOKEN_PREFIX);
  const tokenHash = hashOpaqueToken(token);
  const expiresAt = new Date(
    Date.now() + config.verificationTokenTtlMs
  );
  const now = new Date();

  await prisma.$transaction(async (tx) => {
    await tx.passengerVerificationToken.updateMany({
      where: {
        passengerId,
        channel,
        consumedAt: null,
      },
      data: { consumedAt: now },
    });

    await tx.passengerVerificationToken.create({
      data: {
        passengerId,
        channel,
        tokenHash,
        expiresAt,
      },
    });
  });

  let delivery = {
    delivered: false,
    reason: "sms_provider_not_configured",
  };

  if (channel === "EMAIL") {
    delivery = await sendVerificationEmail({
      to: passenger.email,
      token,
      expiresAt,
      fullName: passenger.fullName,
      channel,
    });
  }

  return {
    channel,
    requested: true,
    deliveryConfigured,
    delivered: delivery.delivered,
    tokenForTest: isTestEnvironment() ? token : null,
  };
}

export async function verifyPassengerToken({ token, channel }) {
  if (!CHANNELS.has(channel)) {
    throw createVerificationError("Unsupported verification channel", 400);
  }

  let rawToken;

  try {
    rawToken = validateOpaqueToken(token, "token");
  } catch {
    throw invalidToken();
  }

  const tokenHash = hashOpaqueToken(rawToken);
  const now = new Date();

  const outcome = await prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw`
      SELECT "id"
      FROM "PassengerVerificationToken"
      WHERE "tokenHash" = ${tokenHash}
      FOR UPDATE
    `;

    if (locked.length === 0) {
      return "INVALID";
    }

    const stored = await tx.passengerVerificationToken.findUnique({
      where: { id: locked[0].id },
      select: {
        id: true,
        passengerId: true,
        channel: true,
        expiresAt: true,
        consumedAt: true,
        passenger: {
          select: { isActive: true },
        },
      },
    });

    if (
      !stored ||
      stored.consumedAt ||
      stored.expiresAt.getTime() <= now.getTime() ||
      stored.channel !== channel ||
      !stored.passenger.isActive
    ) {
      return "INVALID";
    }

    const consumed = await tx.passengerVerificationToken.updateMany({
      where: {
        id: stored.id,
        consumedAt: null,
      },
      data: { consumedAt: now },
    });

    if (consumed.count !== 1) {
      return "INVALID";
    }

    await tx.passenger.update({
      where: { id: stored.passengerId },
      data: {
        [verifiedField(channel)]: now,
      },
    });

    return { passengerId: stored.passengerId, verifiedAt: now };
  });

  if (outcome === "INVALID") {
    throw invalidToken();
  }

  return {
    verified: true,
    channel,
    verifiedAt: outcome.verifiedAt,
  };
}
