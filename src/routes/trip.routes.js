import { Router } from "express";
import {
  createTripController,
  getTripsController,
  getTripByIdController,
  updateTripController,
  cancelTripController,
} from "../controllers/trip.controller.js";
import * as tripSeatController from "../controllers/tripSeat.controller.js";
import { createBookingController } from "../controllers/booking.controller.js";
import { requirePassengerAuth } from "../middleware/passengerAuth.middleware.js";
import { requireAdminApiKey } from "../middleware/adminAuth.middleware.js";

const router = Router();

// Trip reads are public. Administrative schedule writes require the shared
// administrative key until a dedicated operator/admin identity model exists.
router.post("/", requireAdminApiKey, createTripController);
router.get("/", getTripsController);

// Booking creation locks trip-seat inventory for this trip.
router.post(
  "/:tripId/bookings",
  requirePassengerAuth,
  createBookingController
);

// Trip seat inventory and availability. Reads are public; inventory
// initialization and manual status changes are administrative.
// Register literal segments before ":seatId".
router.post(
  "/:tripId/seats/initialize",
  requireAdminApiKey,
  tripSeatController.initializeTripSeatsController
);
router.get(
  "/:tripId/seats/availability",
  tripSeatController.getTripSeatAvailabilityController
);
router.get(
  "/:tripId/seats",
  tripSeatController.getTripSeatsController
);
router.get(
  "/:tripId/seats/:seatId",
  tripSeatController.getTripSeatByIdController
);
router.patch(
  "/:tripId/seats/:seatId/status",
  requireAdminApiKey,
  tripSeatController.updateTripSeatStatusController
);

router.get("/:id", getTripByIdController);
router.patch("/:id", requireAdminApiKey, updateTripController);
router.patch(
  "/:id/cancel",
  requireAdminApiKey,
  cancelTripController
);

export default router;
