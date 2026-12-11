import {
  createPaymentOrder,
  getBookingPayments,
  PaymentError,
  processWebhookEvent,
  verifyPayment,
} from "../services/payment.service.js";

function sendPaymentError(res, error, fallbackMessage) {
  if (error instanceof PaymentError) {
    return res.status(error.statusCode).json({
      success: false,
      message: error.message,
    });
  }

  // Never log gateway payloads, credentials or request bodies here.
  console.error(fallbackMessage, error?.name ?? "UnknownError");

  return res.status(500).json({
    success: false,
    message: fallbackMessage,
  });
}

function parsePositiveInt(value) {
  const number = Number(value);

  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

// POST /api/bookings/:bookingId/payments
export const createPaymentController = async (req, res) => {
  const bookingId = parsePositiveInt(req.params.bookingId);
  const passengerId = parsePositiveInt(req.passenger?.id);
  const idempotencyKey = req.get("Idempotency-Key");

  if (!bookingId) {
    return res.status(400).json({
      success: false,
      message: "Invalid booking ID.",
    });
  }

  if (!passengerId) {
    return res.status(401).json({
      success: false,
      message: "Passenger authentication required.",
    });
  }

  if (!idempotencyKey) {
    return res.status(400).json({
      success: false,
      message: "Idempotency-Key header is required.",
    });
  }

  try {
    const result = await createPaymentOrder({
      bookingId,
      passengerId,
      idempotencyKey,
    });

    return res.status(200).json({
      success: true,
      message: "Payment order created successfully.",
      data: result,
    });
  } catch (error) {
    return sendPaymentError(
      res,
      error,
      "Failed to create payment order."
    );
  }
};

// POST /api/bookings/:bookingId/payments/verify
export const verifyPaymentController = async (req, res) => {
  const bookingId = parsePositiveInt(req.params.bookingId);
  const passengerId = parsePositiveInt(req.passenger?.id);

  if (!bookingId) {
    return res.status(400).json({
      success: false,
      message: "Invalid booking ID.",
    });
  }

  if (!passengerId) {
    return res.status(401).json({
      success: false,
      message: "Passenger authentication required.",
    });
  }

  try {
    const result = await verifyPayment({
      bookingId,
      passengerId,
      orderId: req.body?.razorpay_order_id,
      paymentId: req.body?.razorpay_payment_id,
      signature: req.body?.razorpay_signature,
    });

    return res.status(200).json({
      success: true,
      message: "Payment verified and booking confirmed.",
      data: result,
    });
  } catch (error) {
    return sendPaymentError(
      res,
      error,
      "Failed to verify payment."
    );
  }
};

// GET /api/bookings/:bookingId/payments
export const getBookingPaymentsController = async (req, res) => {
  const bookingId = parsePositiveInt(req.params.bookingId);
  const passengerId = parsePositiveInt(req.passenger?.id);

  if (!bookingId) {
    return res.status(400).json({
      success: false,
      message: "Invalid booking ID.",
    });
  }

  if (!passengerId) {
    return res.status(401).json({
      success: false,
      message: "Passenger authentication required.",
    });
  }

  try {
    const result = await getBookingPayments(bookingId, passengerId);

    return res.status(200).json({
      success: true,
      data: result,
    });
  } catch (error) {
    return sendPaymentError(
      res,
      error,
      "Failed to fetch booking payments."
    );
  }
};

// POST /api/payments/webhook
// This route is intentionally outside passenger authentication. It is
// authenticated solely by the Razorpay webhook signature over the raw body.
export const razorpayWebhookController = async (req, res) => {
  try {
    const result = await processWebhookEvent({
      rawBody: req.body,
      signature: req.get("x-razorpay-signature"),
      eventId: req.get("x-razorpay-event-id"),
    });

    return res.status(200).json({
      success: true,
      received: true,
      duplicate: result.duplicate,
      status: result.status,
    });
  } catch (error) {
    return sendPaymentError(
      res,
      error,
      "Failed to process payment webhook."
    );
  }
};
