import { createHmac, timingSafeEqual } from "node:crypto";
import { prisma as defaultPrisma } from "../config/database.js";
import { getRazorpayInstance } from "../config/razorpay.js";
import { confirmBooking } from "./booking.service.js";
import {
  applyRefundWebhook,
  mapRefund,
} from "./refund.service.js";

export class PaymentError extends Error {
  constructor(message, statusCode = 400) {
    super(message);
    this.name = "PaymentError";
    this.statusCode = statusCode;
  }
}

const ACTIVE_PAYMENT_STATUSES = ["CREATED", "PENDING", "AUTHORIZED"];
const IDEMPOTENCY_KEY_MAX_LENGTH = 128;
const RECONCILIATION_REQUIRED = "RECONCILIATION_REQUIRED";

function createPaymentError(message, statusCode = 400) {
  return new PaymentError(message, statusCode);
}

function asNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : null;
}

function toPaise(amount) {
  const value = Number(amount?.toString?.() ?? amount);

  if (!Number.isFinite(value) || value <= 0) {
    throw createPaymentError("Invalid booking amount.");
  }

  const paise = Math.round(value * 100);

  if (!Number.isSafeInteger(paise) || paise <= 0) {
    throw createPaymentError("Invalid payment amount.");
  }

  return paise;
}

function normalizeCurrency(currency) {
  const value = asNonEmptyString(currency)?.toUpperCase();

  if (!value || !/^[A-Z]{3}$/.test(value)) {
    throw createPaymentError("Invalid booking currency.");
  }

  return value;
}

function getPublicKeyId() {
  return process.env.RAZORPAY_KEY_ID || null;
}

function requireKeySecret() {
  const secret = process.env.RAZORPAY_KEY_SECRET;

  if (!secret) {
    throw createPaymentError("Payment provider is not configured.", 503);
  }

  return secret;
}

function requireWebhookSecret() {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;

  if (!secret) {
    throw createPaymentError("Payment webhook is not configured.", 503);
  }

  return secret;
}

// Constant-time hexadecimal signature comparison.
export function verifySignature(payload, signature, secret) {
  if (typeof signature !== "string" || signature.length === 0) {
    return false;
  }

  const expected = createHmac("sha256", secret)
    .update(payload)
    .digest("hex");
  const expectedBuffer = Buffer.from(expected, "utf8");
  const providedBuffer = Buffer.from(signature, "utf8");

  if (expectedBuffer.length !== providedBuffer.length) {
    return false;
  }

  return timingSafeEqual(expectedBuffer, providedBuffer);
}

export function verifyCheckoutSignature({
  orderId,
  paymentId,
  signature,
  secret,
}) {
  return verifySignature(
    `${orderId}|${paymentId}`,
    signature,
    secret ?? requireKeySecret()
  );
}

function mapPayment(payment) {
  return {
    id: payment.id,
    bookingId: payment.bookingId,
    provider: payment.provider,
    status: payment.status,
    amount: payment.amount.toFixed(2),
    amountPaise: toPaise(payment.amount.toString()),
    currency: payment.currency,
    gatewayOrderId: payment.gatewayOrderId,
    gatewayPaymentId: payment.gatewayPaymentId,
    paymentMethod: payment.paymentMethod,
    failureCode: payment.failureCode,
    failureDescription: payment.failureDescription,
    authorizedAt: payment.authorizedAt,
    capturedAt: payment.capturedAt,
    failedAt: payment.failedAt,
    refunds: (payment.refunds ?? []).map(mapRefund),
    createdAt: payment.createdAt,
    updatedAt: payment.updatedAt,
  };
}

function buildOrderResponse(payment) {
  return {
    paymentId: payment.id,
    bookingId: payment.bookingId,
    orderId: payment.gatewayOrderId,
    amount: toPaise(payment.amount.toString()),
    currency: payment.currency,
    status: payment.status,
    keyId: getPublicKeyId(),
  };
}

function isRecordNotFound(error) {
  return error?.code === "P2025";
}

async function markPaymentFailed(prisma, paymentId, description) {
  await prisma.payment
    .updateMany({
      where: {
        id: paymentId,
        status: { not: "CAPTURED" },
      },
      data: {
        status: "FAILED",
        failureDescription: description.slice(0, 500),
        failedAt: new Date(),
      },
    })
    .catch(() => {});
}

async function recordReconciliationFailure(paymentId, description) {
  await defaultPrisma.payment
    .updateMany({
      where: {
        id: paymentId,
        status: { not: "CAPTURED" },
      },
      data: {
        failureCode: RECONCILIATION_REQUIRED,
        failureDescription: description.slice(0, 500),
        failedAt: new Date(),
      },
    })
    .catch(() => {});
}

async function reloadPayment(paymentId) {
  const payment = await defaultPrisma.payment.findUnique({
    where: { id: paymentId },
  });

  if (!payment) {
    throw createPaymentError("Payment not found.", 404);
  }

  return payment;
}

async function markPaymentCaptured(payment, gatewayPayment) {
  try {
    return await defaultPrisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT id
        FROM "Payment"
        WHERE id = ${payment.id}
        FOR UPDATE
      `;

      const current = await tx.payment.findUnique({
        where: { id: payment.id },
      });

      if (!current) {
        throw createPaymentError("Payment not found.", 404);
      }

      if (current.status === "CAPTURED") {
        return current;
      }

      return tx.payment.update({
        where: { id: current.id },
        data: {
          status: "CAPTURED",
          capturedAt: new Date(),
          gatewayPaymentId: gatewayPayment.id,
          paymentMethod: gatewayPayment.method ?? current.paymentMethod,
          failureCode: null,
          failureDescription: null,
          failedAt: null,
          gatewayMetadata: {
            orderId: gatewayPayment.order_id,
            paymentId: gatewayPayment.id,
            status: gatewayPayment.status,
            currency: gatewayPayment.currency,
          },
        },
      });
    });
  } catch (error) {
    if (error?.code === "P2002") {
      throw createPaymentError(
        "Payment has already been processed.",
        409
      );
    }

    throw error;
  }
}

function isBookingAlreadyConfirmed(error) {
  return (
    error?.statusCode === 409 &&
    typeof error.message === "string" &&
    /already confirmed/i.test(error.message)
  );
}

async function ensureBookingConfirmed(payment) {
  const booking = await defaultPrisma.booking.findUnique({
    where: { id: payment.bookingId },
    select: { id: true, status: true },
  });

  if (!booking) {
    await recordReconciliationFailure(
      payment.id,
      "Booking no longer exists after payment capture."
    );

    throw createPaymentError(
      "Payment was captured but the booking could not be confirmed. Reconciliation is required.",
      409
    );
  }

  if (booking.status === "CONFIRMED") {
    return;
  }

  if (booking.status !== "PENDING") {
    await recordReconciliationFailure(
      payment.id,
      "Booking was no longer pending after payment capture."
    );

    throw createPaymentError(
      "Payment was captured but the booking could not be confirmed. Reconciliation is required.",
      409
    );
  }

  try {
    await confirmBooking(booking.id, {
      actor: "system:payment",
      reason: "Verified captured payment",
    });
  } catch (error) {
    if (isBookingAlreadyConfirmed(error)) {
      return;
    }

    const current = await defaultPrisma.booking.findUnique({
      where: { id: booking.id },
      select: { status: true },
    });

    if (current?.status === "CONFIRMED") {
      return;
    }

    const reason =
      error?.statusCode === 409 && /expired/i.test(error.message ?? "")
        ? "Booking expired before the captured payment could be confirmed."
        : "Booking confirmation failed after payment capture.";

    await recordReconciliationFailure(payment.id, reason);

    throw createPaymentError(
      "Payment was captured but the booking could not be confirmed. Reconciliation is required.",
      409
    );
  }
}

// Confirms the booking first and only then marks the payment captured. If
// confirmation fails, the payment is never reported as successful.
async function finalizeCapturedPayment({ paymentId, gatewayPayment }) {
  const payment = await reloadPayment(paymentId);

  await ensureBookingConfirmed(payment);

  const captured = await markPaymentCaptured(payment, gatewayPayment);

  return {
    payment: captured,
    bookingStatus: "CONFIRMED",
    idempotent: payment.status === "CAPTURED",
  };
}

function validateIdempotencyKey(value) {
  const key = asNonEmptyString(value);

  if (!key || key.length > IDEMPOTENCY_KEY_MAX_LENGTH) {
    throw createPaymentError(
      `A valid Idempotency-Key header is required (1-${IDEMPOTENCY_KEY_MAX_LENGTH} characters).`
    );
  }

  return key;
}

function assertSeatsStillLocked(booking) {
  if (!booking.seats || booking.seats.length === 0) {
    throw createPaymentError("Booking has no active seats.", 409);
  }

  const seatsValid = booking.seats.every(
    (seat) =>
      seat.isActive &&
      seat.tripSeat &&
      seat.tripSeat.tripId === booking.tripId &&
      seat.tripSeat.status === "LOCKED"
  );

  if (!seatsValid) {
    throw createPaymentError(
      "Seats are no longer locked by this booking.",
      409
    );
  }
}

export const createPaymentOrder = async ({
  prisma = defaultPrisma,
  bookingId,
  passengerId,
  idempotencyKey,
}) => {
  if (!Number.isSafeInteger(bookingId) || bookingId <= 0) {
    throw createPaymentError("Invalid booking ID.");
  }

  if (!Number.isSafeInteger(passengerId) || passengerId <= 0) {
    throw createPaymentError("Passenger authentication required.", 401);
  }

  const key = validateIdempotencyKey(idempotencyKey);

  let razorpay;

  try {
    razorpay = getRazorpayInstance();
  } catch {
    throw createPaymentError("Payment provider is not configured.", 503);
  }

  // Locking the booking row serializes concurrent order requests for the same
  // booking, even when they use different idempotency keys.
  const paymentAttempt = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`
      SELECT id
      FROM "Booking"
      WHERE id = ${bookingId}
      FOR UPDATE
    `;

    const booking = await tx.booking.findFirst({
      where: {
        id: bookingId,
        passengerId,
      },
      include: {
        seats: {
          select: {
            isActive: true,
            tripSeat: {
              select: {
                id: true,
                tripId: true,
                status: true,
              },
            },
          },
        },
      },
    });

    if (!booking) {
      throw createPaymentError("Booking not found.", 404);
    }

    if (booking.status !== "PENDING") {
      throw createPaymentError(
        "Booking is not eligible for payment.",
        409
      );
    }

    if (!booking.expiresAt || booking.expiresAt <= new Date()) {
      throw createPaymentError("Booking has expired.", 409);
    }

    assertSeatsStillLocked(booking);

    const existing = await tx.payment.findUnique({
      where: { idempotencyKey: key },
    });

    if (existing) {
      if (existing.bookingId !== booking.id) {
        throw createPaymentError("Idempotency key already used.", 409);
      }

      if (existing.status === "CAPTURED") {
        return { payment: existing, existing: true };
      }

      if (
        existing.gatewayOrderId &&
        ACTIVE_PAYMENT_STATUSES.includes(existing.status)
      ) {
        return { payment: existing, existing: true };
      }

      if (
        existing.status === "CREATED" ||
        existing.status === "PENDING" ||
        existing.status === "AUTHORIZED"
      ) {
        throw createPaymentError(
          "Payment attempt is already being processed.",
          409
        );
      }
    }

    const activePayment = await tx.payment.findFirst({
      where: {
        bookingId: booking.id,
        status: { in: ACTIVE_PAYMENT_STATUSES },
        ...(existing ? { id: { not: existing.id } } : {}),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });

    if (activePayment) {
      if (activePayment.gatewayOrderId) {
        return { payment: activePayment, existing: true };
      }

      throw createPaymentError(
        "Another payment attempt is being processed.",
        409
      );
    }

    const amount = toPaise(booking.totalAmount.toString());
    const currency = normalizeCurrency(booking.currency);

    const payment = existing
      ? await tx.payment.update({
          where: { id: existing.id },
          data: {
            status: "CREATED",
            gatewayOrderId: null,
            gatewayPaymentId: null,
            paymentMethod: null,
            failureCode: null,
            failureDescription: null,
            gatewayMetadata: null,
            authorizedAt: null,
            capturedAt: null,
            failedAt: null,
          },
        })
      : await tx.payment.create({
          data: {
            bookingId: booking.id,
            amount: booking.totalAmount,
            currency,
            provider: "RAZORPAY",
            status: "CREATED",
            idempotencyKey: key,
          },
        });

    return { payment, amount, existing: false };
  });

  if (paymentAttempt.existing) {
    return buildOrderResponse(paymentAttempt.payment);
  }

  const { payment, amount } = paymentAttempt;

  try {
    const order = await razorpay.orders.create({
      amount,
      currency: payment.currency,
      receipt: `booking_${payment.bookingId}_payment_${payment.id}`,
      notes: {
        bookingId: String(payment.bookingId),
        paymentId: String(payment.id),
      },
    });

    if (!order || typeof order.id !== "string" || !order.id) {
      throw new Error("Invalid order response");
    }

    const updatedPayment = await prisma.payment.update({
      where: { id: payment.id },
      data: {
        gatewayOrderId: order.id,
        status: "PENDING",
      },
    });

    return buildOrderResponse(updatedPayment);
  } catch (error) {
    await markPaymentFailed(
      prisma,
      payment.id,
      "Razorpay order creation failed."
    );

    if (error?.code === "P2002") {
      throw createPaymentError(
        "Payment order already exists. Please retry with a new idempotency key.",
        409
      );
    }

    throw createPaymentError(
      "Unable to create payment order. Please try again.",
      502
    );
  }
};

async function findPaymentForVerification(bookingId, paymentId) {
  const payment = await defaultPrisma.payment.findFirst({
    where: {
      bookingId,
      gatewayOrderId: paymentId,
    },
  });

  if (!payment) {
    throw createPaymentError(
      "Payment not found for this booking.",
      400
    );
  }

  return payment;
}

export async function verifyPayment({
  bookingId,
  passengerId,
  orderId,
  paymentId,
  signature,
}) {
  if (!Number.isSafeInteger(bookingId) || bookingId <= 0) {
    throw createPaymentError("Invalid booking ID.");
  }

  if (!Number.isSafeInteger(passengerId) || passengerId <= 0) {
    throw createPaymentError("Passenger authentication required.", 401);
  }

  const gatewayOrderId = asNonEmptyString(orderId);
  const gatewayPaymentId = asNonEmptyString(paymentId);

  if (!gatewayOrderId || !gatewayPaymentId) {
    throw createPaymentError(
      "Razorpay order ID and payment ID are required."
    );
  }

  const booking = await defaultPrisma.booking.findFirst({
    where: {
      id: bookingId,
      passengerId,
    },
    select: {
      id: true,
      status: true,
    },
  });

  if (!booking) {
    throw createPaymentError("Booking not found.", 404);
  }

  if (
    booking.status !== "PENDING" &&
    booking.status !== "CONFIRMED"
  ) {
    throw createPaymentError("Booking is not eligible for payment.", 409);
  }

  const payment = await findPaymentForVerification(
    bookingId,
    gatewayOrderId
  );

  if (
    payment.gatewayPaymentId &&
    payment.gatewayPaymentId !== gatewayPaymentId
  ) {
    throw createPaymentError(
      "Payment has already been processed.",
      409
    );
  }

  const duplicate = await defaultPrisma.payment.findUnique({
    where: { gatewayPaymentId },
    select: { id: true },
  });

  if (duplicate && duplicate.id !== payment.id) {
    throw createPaymentError(
      "Payment has already been processed.",
      409
    );
  }

  if (
    !verifyCheckoutSignature({
      orderId: gatewayOrderId,
      paymentId: gatewayPaymentId,
      signature,
    })
  ) {
    throw createPaymentError("Invalid payment signature.");
  }

  let gatewayPayment;

  try {
    gatewayPayment = await getRazorpayInstance().payments.fetch(
      gatewayPaymentId
    );
  } catch {
    throw createPaymentError(
      "Unable to verify payment with the payment provider. Please retry.",
      502
    );
  }

  if (
    !gatewayPayment ||
    String(gatewayPayment.id) !== gatewayPaymentId
  ) {
    throw createPaymentError(
      "Invalid payment response from the payment provider.",
      502
    );
  }

  if (gatewayPayment.order_id !== payment.gatewayOrderId) {
    throw createPaymentError("Payment order mismatch.");
  }

  if (
    normalizeCurrency(gatewayPayment.currency) !==
    normalizeCurrency(payment.currency)
  ) {
    throw createPaymentError("Payment currency mismatch.");
  }

  if (Number(gatewayPayment.amount) !== toPaise(payment.amount.toString())) {
    throw createPaymentError("Payment amount mismatch.");
  }

  if (gatewayPayment.status !== "captured") {
    throw createPaymentError("Payment has not been captured.", 409);
  }

  const result = await finalizeCapturedPayment({
    paymentId: payment.id,
    gatewayPayment,
  });

  return {
    ...mapPayment(result.payment),
    bookingStatus: result.bookingStatus,
    idempotent: result.idempotent,
  };
}

export async function getBookingPayments(bookingId, passengerId) {
  if (!Number.isSafeInteger(bookingId) || bookingId <= 0) {
    throw createPaymentError("Invalid booking ID.");
  }

  if (!Number.isSafeInteger(passengerId) || passengerId <= 0) {
    throw createPaymentError("Passenger authentication required.", 401);
  }

  const booking = await defaultPrisma.booking.findFirst({
    where: {
      id: bookingId,
      passengerId,
    },
    select: { id: true },
  });

  if (!booking) {
    throw createPaymentError("Booking not found.", 404);
  }

  const payments = await defaultPrisma.payment.findMany({
    where: { bookingId: booking.id },
    include: {
      refunds: {
        orderBy: [{ id: "desc" }],
      },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });

  return {
    bookingId: booking.id,
    payments: payments.map(mapPayment),
  };
}

function parseWebhookPayload(rawBody) {
  if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) {
    throw createPaymentError("Invalid webhook payload.");
  }

  let payload;

  try {
    payload = JSON.parse(rawBody.toString("utf8"));
  } catch {
    throw createPaymentError("Invalid webhook payload.");
  }

  if (
    !payload ||
    typeof payload !== "object" ||
    typeof payload.event !== "string" ||
    payload.event.trim().length === 0
  ) {
    throw createPaymentError("Invalid webhook payload.");
  }

  return payload;
}

function validatePaymentEntity(payload) {
  const entity = payload?.payload?.payment?.entity;

  if (
    !entity ||
    typeof entity !== "object" ||
    !asNonEmptyString(entity.id) ||
    !asNonEmptyString(entity.order_id)
  ) {
    throw createPaymentError("Invalid webhook payment payload.");
  }

  return entity;
}

function validateRefundEntity(payload) {
  const entity = payload?.payload?.refund?.entity;

  if (
    !entity ||
    typeof entity !== "object" ||
    !asNonEmptyString(entity.id) ||
    !asNonEmptyString(entity.payment_id)
  ) {
    throw createPaymentError("Invalid webhook refund payload.");
  }

  return entity;
}

async function handleCapturedEvent(payload) {
  const entity = validatePaymentEntity(payload);

  const payment = await defaultPrisma.payment.findUnique({
    where: { gatewayOrderId: entity.order_id },
  });

  if (!payment) {
    return { status: "IGNORED" };
  }

  if (
    normalizeCurrency(entity.currency) !==
      normalizeCurrency(payment.currency) ||
    Number(entity.amount) !== toPaise(payment.amount.toString())
  ) {
    await defaultPrisma.payment.updateMany({
      where: {
        id: payment.id,
        status: { not: "CAPTURED" },
      },
      data: {
        failureCode: "WEBHOOK_AMOUNT_MISMATCH",
        failureDescription:
          "Verified webhook payment details did not match the stored attempt.",
        failedAt: new Date(),
      },
    });

    return { status: "FAILED", paymentId: payment.id };
  }

  const duplicate = await defaultPrisma.payment.findUnique({
    where: { gatewayPaymentId: entity.id },
    select: { id: true },
  });

  if (duplicate && duplicate.id !== payment.id) {
    return { status: "FAILED", paymentId: payment.id };
  }

  try {
    await finalizeCapturedPayment({
      paymentId: payment.id,
      gatewayPayment: entity,
    });

    return { status: "PROCESSED", paymentId: payment.id };
  } catch (error) {
    if (error instanceof PaymentError) {
      return { status: "FAILED", paymentId: payment.id };
    }

    throw error;
  }
}

async function handleFailedEvent(payload) {
  const entity = validatePaymentEntity(payload);

  const payment = await defaultPrisma.payment.findFirst({
    where: {
      OR: [
        { gatewayOrderId: entity.order_id },
        { gatewayPaymentId: entity.id },
      ],
    },
  });

  if (!payment) {
    return { status: "IGNORED" };
  }

  if (payment.status === "CAPTURED") {
    return { status: "PROCESSED", paymentId: payment.id };
  }

  const gatewayPaymentIdOwner = await defaultPrisma.payment.findUnique({
    where: { gatewayPaymentId: entity.id },
    select: { id: true },
  });
  const canStoreGatewayPaymentId =
    !gatewayPaymentIdOwner || gatewayPaymentIdOwner.id === payment.id;

  await defaultPrisma.payment.updateMany({
    where: {
      id: payment.id,
      status: { not: "CAPTURED" },
    },
    data: {
      status: "FAILED",
      ...(canStoreGatewayPaymentId
        ? { gatewayPaymentId: entity.id }
        : {}),
      paymentMethod: asNonEmptyString(entity.method) ?? null,
      failureCode:
        asNonEmptyString(entity.error_code)?.slice(0, 100) ??
        "PAYMENT_FAILED",
      failureDescription:
        asNonEmptyString(entity.error_description)?.slice(0, 500) ??
        "Payment failed at the payment provider.",
      failedAt: new Date(),
    },
  });

  return { status: "PROCESSED", paymentId: payment.id };
}

function validateWebhookShape(payload) {
  if (
    payload.event === "payment.captured" ||
    payload.event === "payment.failed"
  ) {
    validatePaymentEntity(payload);
  }

  if (
    payload.event === "refund.processed" ||
    payload.event === "refund.failed"
  ) {
    validateRefundEntity(payload);
  }
}

async function handleRefundEvent(payload) {
  const entity = validateRefundEntity(payload);

  return applyRefundWebhook({
    event: payload.event,
    entity,
  });
}

async function handleWebhookEvent(payload) {
  switch (payload.event) {
    case "payment.captured":
      return handleCapturedEvent(payload);
    case "payment.failed":
      return handleFailedEvent(payload);
    case "refund.processed":
    case "refund.failed":
      return handleRefundEvent(payload);
    default:
      return { status: "IGNORED" };
  }
}

function isDuplicateKeyError(error) {
  return error?.code === "P2002";
}

export async function processWebhookEvent({
  rawBody,
  signature,
  eventId,
}) {
  const secret = requireWebhookSecret();
  const normalizedEventId = asNonEmptyString(eventId);

  if (!normalizedEventId || normalizedEventId.length > 200) {
    throw createPaymentError("Missing webhook event ID.");
  }

  if (
    typeof signature !== "string" ||
    !verifySignature(rawBody, signature, secret)
  ) {
    throw createPaymentError("Invalid webhook signature.");
  }

  const payload = parseWebhookPayload(rawBody);
  validateWebhookShape(payload);

  let eventRecord = await defaultPrisma.webhookEvent.findUnique({
    where: { eventId: normalizedEventId },
  });

  if (eventRecord) {
    if (
      eventRecord.status === "PROCESSED" ||
      eventRecord.status === "IGNORED" ||
      eventRecord.status === "PROCESSING"
    ) {
      return {
        duplicate: true,
        status: eventRecord.status,
      };
    }

    eventRecord = await defaultPrisma.webhookEvent.update({
      where: { id: eventRecord.id },
      data: {
        status: "PROCESSING",
        signatureVerified: true,
        processingError: null,
      },
    });
  } else {
    try {
      eventRecord = await defaultPrisma.webhookEvent.create({
        data: {
          provider: "RAZORPAY",
          eventId: normalizedEventId,
          eventType: payload.event,
          status: "PROCESSING",
          payload,
          signatureVerified: true,
        },
      });
    } catch (error) {
      if (!isDuplicateKeyError(error)) {
        throw error;
      }

      const existing = await defaultPrisma.webhookEvent.findUnique({
        where: { eventId: normalizedEventId },
      });

      return {
        duplicate: true,
        status: existing?.status ?? "RECEIVED",
      };
    }
  }

  try {
    const result = await handleWebhookEvent(payload);

    await defaultPrisma.webhookEvent.update({
      where: { id: eventRecord.id },
      data: {
        status: result.status,
        paymentId: result.paymentId ?? null,
        processedAt: new Date(),
        processingError: null,
      },
    });

    return {
      duplicate: false,
      status: result.status,
    };
  } catch (error) {
    if (error instanceof PaymentError) {
      await defaultPrisma.webhookEvent
        .update({
          where: { id: eventRecord.id },
          data: {
            status: "FAILED",
            processedAt: new Date(),
            processingError: error.message.slice(0, 500),
          },
        })
        .catch(() => {});

      return {
        duplicate: false,
        status: "FAILED",
      };
    }

    if (!isRecordNotFound(error)) {
      await defaultPrisma.webhookEvent
        .update({
          where: { id: eventRecord.id },
          data: {
            status: "FAILED",
            processedAt: new Date(),
            processingError: "Webhook processing failed.",
          },
        })
        .catch(() => {});
    }

    throw error;
  }
}
