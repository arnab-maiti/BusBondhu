import { Prisma } from "@prisma/client";
import { prisma as defaultPrisma } from "../config/database.js";
import { getRazorpayInstance } from "../config/razorpay.js";

const REFUND_REQUEST_FAILED = "REFUND_REQUEST_FAILED";
const REFUND_NOT_ELIGIBLE = "REFUND_NOT_ELIGIBLE";
const REFUND_AMOUNT_MISMATCH = "REFUND_AMOUNT_MISMATCH";
const WEBHOOK_AMOUNT_MISMATCH = "WEBHOOK_AMOUNT_MISMATCH";
const PAYMENT_PROVIDER_UNAVAILABLE = "PAYMENT_PROVIDER_UNAVAILABLE";

function asNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : null;
}

function formatMoney(value) {
  if (value === null || value === undefined) {
    return null;
  }

  return new Prisma.Decimal(value).toFixed(2);
}

function toPaise(value) {
  const amount = Number(value?.toString?.() ?? value);

  if (!Number.isFinite(amount) || amount <= 0) {
    return null;
  }

  const paise = Math.round(amount * 100);

  return Number.isSafeInteger(paise) && paise > 0 ? paise : null;
}

export function mapRefund(refund) {
  if (!refund) {
    return null;
  }

  return {
    id: refund.id,
    paymentId: refund.paymentId,
    provider: refund.provider,
    status: refund.status,
    amount: formatMoney(refund.amount),
    amountPaise: toPaise(refund.amount),
    currency: refund.currency,
    reason: refund.reason,
    gatewayRefundId: refund.gatewayRefundId,
    failureCode: refund.failureCode,
    failureDescription: refund.failureDescription,
    requestedAt: refund.requestedAt,
    processedAt: refund.processedAt,
    failedAt: refund.failedAt,
    createdAt: refund.createdAt,
    updatedAt: refund.updatedAt,
  };
}

// A captured payment may have at most one refund record. Reading through the
// payment relation keeps the lookup valid even when the cancellation is
// retried after the booking has already moved to CANCELLED.
export async function findBookingRefund(client, bookingId) {
  return client.refund.findFirst({
    where: {
      payment: {
        bookingId,
      },
    },
    orderBy: [{ id: "desc" }],
  });
}

// Creates the refund intent inside the same transaction that cancels the
// booking. No external network call is made here; Razorpay is contacted only
// after the cancellation has committed.
export async function createRefundForBooking(
  tx,
  bookingId,
  { reason } = {}
) {
  const payment = await tx.payment.findFirst({
    where: {
      bookingId,
      status: "CAPTURED",
    },
    orderBy: [{ capturedAt: "desc" }, { id: "desc" }],
  });

  if (!payment) {
    return null;
  }

  const existing = await tx.refund.findUnique({
    where: { paymentId: payment.id },
  });

  if (existing) {
    return existing;
  }

  try {
    return await tx.refund.create({
      data: {
        paymentId: payment.id,
        provider: payment.provider,
        status: "REQUESTED",
        amount: payment.amount,
        currency: payment.currency,
        reason:
          typeof reason === "string" && reason.trim()
            ? reason.trim().slice(0, 200)
            : null,
      },
    });
  } catch (error) {
    // The unique paymentId constraint is the final guard for two concurrent
    // cancellations that both observed a captured payment.
    if (error?.code === "P2002") {
      return tx.refund.findUnique({
        where: { paymentId: payment.id },
      });
    }

    throw error;
  }
}

async function markRefundFailed(refundId, failureCode, description) {
  await defaultPrisma.refund.updateMany({
    where: {
      id: refundId,
      status: { not: "PROCESSED" },
    },
    data: {
      status: "FAILED",
      failureCode,
      failureDescription: description.slice(0, 500),
      failedAt: new Date(),
    },
  });

  return defaultPrisma.refund.findUnique({
    where: { id: refundId },
  });
}

function validateRefundResponse(response, refund) {
  const gatewayRefundId = asNonEmptyString(response?.id);

  if (!gatewayRefundId) {
    throw new Error("Invalid refund response");
  }

  if (response.currency && response.currency !== refund.currency) {
    throw new Error("Refund currency mismatch");
  }

  const expectedAmount = toPaise(refund.amount);
  const responseAmount = Number(response.amount);

  if (
    Number.isFinite(responseAmount) &&
    expectedAmount !== null &&
    responseAmount !== expectedAmount
  ) {
    throw new Error("Refund amount mismatch");
  }

  return gatewayRefundId;
}

// Requests a full refund from Razorpay. Every state transition is guarded in
// the database and a failure is recorded as FAILED; the provider is never
// assumed to have refunded before it confirms.
export async function requestRefund(refundId) {
  if (!Number.isSafeInteger(refundId) || refundId <= 0) {
    return null;
  }

  const claimed = await defaultPrisma.refund.updateMany({
    where: {
      id: refundId,
      status: "REQUESTED",
    },
    data: {
      status: "PROCESSING",
      failureCode: null,
      failureDescription: null,
      failedAt: null,
    },
  });

  const refund = await defaultPrisma.refund.findUnique({
    where: { id: refundId },
    include: {
      payment: true,
    },
  });

  if (!refund) {
    return null;
  }

  // A concurrent or repeated cancellation must not call Razorpay twice.
  if (claimed.count === 0) {
    return mapRefund(refund);
  }

  if (refund.provider !== "RAZORPAY") {
    return mapRefund(
      await markRefundFailed(
        refund.id,
        REFUND_NOT_ELIGIBLE,
        "Refund provider is not supported."
      )
    );
  }

  if (
    refund.payment.status !== "CAPTURED" ||
    !refund.payment.gatewayPaymentId
  ) {
    return mapRefund(
      await markRefundFailed(
        refund.id,
        REFUND_NOT_ELIGIBLE,
        "The captured payment is no longer eligible for a refund."
      )
    );
  }

  const amount = toPaise(refund.amount);

  if (amount === null) {
    return mapRefund(
      await markRefundFailed(
        refund.id,
        REFUND_AMOUNT_MISMATCH,
        "Stored refund amount is invalid."
      )
    );
  }

  let razorpay;

  try {
    razorpay = getRazorpayInstance();
  } catch {
    return mapRefund(
      await markRefundFailed(
        refund.id,
        PAYMENT_PROVIDER_UNAVAILABLE,
        "Payment provider is not configured."
      )
    );
  }

  try {
    const response = await razorpay.payments.refund(
      refund.payment.gatewayPaymentId,
      {
        amount,
        currency: refund.currency,
        notes: {
          refundId: String(refund.id),
          bookingId: String(refund.payment.bookingId),
        },
      }
    );

    const gatewayRefundId = validateRefundResponse(response, refund);
    const processed = response.status === "processed";
    const failed = response.status === "failed";

    const updated = await defaultPrisma.refund.updateMany({
      where: {
        id: refund.id,
        status: { not: "PROCESSED" },
      },
      data: {
        gatewayRefundId,
        status: processed ? "PROCESSED" : failed ? "FAILED" : "PROCESSING",
        processedAt: processed ? new Date() : null,
        failedAt: failed ? new Date() : null,
        failureCode: failed
          ? asNonEmptyString(response.error_code)?.slice(0, 100) ??
            "REFUND_FAILED"
          : null,
        failureDescription: failed
          ? asNonEmptyString(response.error_description)?.slice(0, 500) ??
            "Refund failed at the payment provider."
          : null,
      },
    });

    if (updated.count === 0) {
      return mapRefund(
        await defaultPrisma.refund.findUnique({
          where: { id: refund.id },
        })
      );
    }

    return mapRefund(
      await defaultPrisma.refund.findUnique({
        where: { id: refund.id },
      })
    );
  } catch (error) {
    console.error(
      `Razorpay refund request failed for refund ${refund.id}:`,
      error?.name ?? "UnknownError"
    );

    return mapRefund(
      await markRefundFailed(
        refund.id,
        REFUND_REQUEST_FAILED,
        "Razorpay refund request failed. Manual reconciliation is required."
      )
    );
  }
}

// Applies a verified `refund.processed` / `refund.failed` webhook. The caller
// has already checked the signature and the shape of the refund entity.
export async function applyRefundWebhook({ event, entity }) {
  const gatewayRefundId = asNonEmptyString(entity?.id);
  const gatewayPaymentId = asNonEmptyString(entity?.payment_id);

  if (!gatewayRefundId || !gatewayPaymentId) {
    return { status: "IGNORED" };
  }

  const payment = await defaultPrisma.payment.findUnique({
    where: { gatewayPaymentId },
    select: {
      id: true,
      bookingId: true,
      currency: true,
    },
  });

  if (!payment) {
    return { status: "IGNORED" };
  }

  let refund = await defaultPrisma.refund.findUnique({
    where: { paymentId: payment.id },
  });

  if (!refund) {
    refund = await defaultPrisma.refund.findUnique({
      where: { gatewayRefundId },
    });
  }

  if (!refund) {
    return { status: "IGNORED" };
  }

  const expectedAmount = toPaise(refund.amount);
  const receivedAmount = Number(entity.amount);

  if (
    (Number.isFinite(receivedAmount) &&
      expectedAmount !== null &&
      receivedAmount !== expectedAmount) ||
    (entity.currency && entity.currency !== refund.currency)
  ) {
    await defaultPrisma.refund.updateMany({
      where: {
        id: refund.id,
        status: { not: "PROCESSED" },
      },
      data: {
        status: "FAILED",
        gatewayRefundId: refund.gatewayRefundId ?? gatewayRefundId,
        failureCode: WEBHOOK_AMOUNT_MISMATCH,
        failureDescription:
          "Verified refund webhook details did not match the stored refund.",
        failedAt: new Date(),
      },
    });

    return { status: "FAILED", paymentId: payment.id };
  }

  if (event === "refund.processed") {
    await defaultPrisma.refund.updateMany({
      where: {
        id: refund.id,
        status: { not: "PROCESSED" },
      },
      data: {
        status: "PROCESSED",
        gatewayRefundId: refund.gatewayRefundId ?? gatewayRefundId,
        processedAt: new Date(),
        failedAt: null,
        failureCode: null,
        failureDescription: null,
      },
    });

    return { status: "PROCESSED", paymentId: payment.id };
  }

  if (event === "refund.failed") {
    await defaultPrisma.refund.updateMany({
      where: {
        id: refund.id,
        status: { not: "PROCESSED" },
      },
      data: {
        status: "FAILED",
        gatewayRefundId: refund.gatewayRefundId ?? gatewayRefundId,
        failureCode:
          asNonEmptyString(entity.error_code)?.slice(0, 100) ??
          "REFUND_FAILED",
        failureDescription:
          asNonEmptyString(entity.error_description)?.slice(0, 500) ??
          "Refund failed at the payment provider.",
        failedAt: new Date(),
      },
    });

    return { status: "PROCESSED", paymentId: payment.id };
  }

  return { status: "IGNORED" };
}

export default {
  applyRefundWebhook,
  createRefundForBooking,
  findBookingRefund,
  mapRefund,
  requestRefund,
};
