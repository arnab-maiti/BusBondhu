import { Prisma } from "@prisma/client";

export const MAX_SEATS_PER_BOOKING = 10;

const DEFAULT_LOCK_DURATION_MINUTES = 5;
const DEFAULT_SEAT_PRICE_INR = "500.00";
const DEFAULT_CANCELLATION_CUTOFF_MINUTES = 120;
const DEFAULT_CURRENCY = "INR";

function createConfigurationError(message) {
  const error = new Error(message);
  error.statusCode = 500;
  error.isConfigurationError = true;
  return error;
}

function readInteger(name, fallback, min, max) {
  const raw = process.env[name];

  if (raw === undefined || raw === "") {
    return fallback;
  }

  const value = Number(raw);

  if (!Number.isInteger(value) || value < min || value > max) {
    throw createConfigurationError(
      `${name} must be an integer between ${min} and ${max}`
    );
  }

  return value;
}

export function getBookingConfig() {
  const lockDurationMinutes = readInteger(
    "BOOKING_LOCK_DURATION_MINUTES",
    DEFAULT_LOCK_DURATION_MINUTES,
    1,
    60
  );

  const cancellationCutoffMinutes = readInteger(
    "BOOKING_CANCELLATION_CUTOFF_MINUTES",
    DEFAULT_CANCELLATION_CUTOFF_MINUTES,
    0,
    10080
  );

  const priceText = (
    process.env.BOOKING_SEAT_PRICE_INR ?? DEFAULT_SEAT_PRICE_INR
  ).trim();

  if (!/^\d{1,6}(\.\d{1,2})?$/.test(priceText)) {
    throw createConfigurationError(
      "BOOKING_SEAT_PRICE_INR must be a positive amount with at most two decimal places"
    );
  }

  const seatPrice = new Prisma.Decimal(priceText);

  if (seatPrice.lte(0)) {
    throw createConfigurationError(
      "BOOKING_SEAT_PRICE_INR must be greater than zero"
    );
  }

  const currency = (
    process.env.BOOKING_CURRENCY ?? DEFAULT_CURRENCY
  ).trim().toUpperCase();

  if (!/^[A-Z]{3}$/.test(currency)) {
    throw createConfigurationError(
      "BOOKING_CURRENCY must be a three-letter currency code"
    );
  }

  return {
    lockDurationMs: lockDurationMinutes * 60 * 1000,
    cancellationCutoffMs: cancellationCutoffMinutes * 60 * 1000,
    seatPrice,
    currency,
  };
}
