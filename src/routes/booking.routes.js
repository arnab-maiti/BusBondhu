import { Router } from "express";

import {
  adminGetBookingByIdController,
  cancelBookingController,
  confirmBookingController,
  createBookingAliasController,
  getBookingByIdController,
  getBookingByReferenceController,
} from "../controllers/booking.controller.js";

import {
  createPaymentController,
  getBookingPaymentsController,
  verifyPaymentController,
} from "../controllers/payment.controller.js";

import { requireAdminApiKey } from "../middleware/adminAuth.middleware.js";
import { requirePassengerAuth } from "../middleware/passengerAuth.middleware.js";

const router = Router();

// Administrative reads use the shared administrative key and must be
// registered before the passenger authentication middleware below.
router.get(
  "/admin/:bookingId",
  requireAdminApiKey,
  adminGetBookingByIdController
);

router.use(requirePassengerAuth);

// Canonical booking-creation alias: body { tripId, seatIds }.
router.post("/", createBookingAliasController);

// Register literal and nested routes before the generic booking ID route.
router.get(
  "/reference/:bookingReference",
  getBookingByReferenceController
);

router.get("/:bookingId/payments", getBookingPaymentsController);
router.post("/:bookingId/payments/verify", verifyPaymentController);
router.post("/:bookingId/payments", createPaymentController);

router.get("/:bookingId", getBookingByIdController);

router.post("/:bookingId/confirm", confirmBookingController);

router.post("/:bookingId/cancel", cancelBookingController);

export default router;
