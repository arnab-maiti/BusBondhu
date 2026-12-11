import { Router } from "express";
import * as busController from "../controllers/bus.controller.js";
import * as seatController from "../controllers/seat.controller.js";
import { requireAdminApiKey } from "../middleware/adminAuth.middleware.js";
import { requireGpsApiKey } from "../middleware/gpsAuth.middleware.js";
import { gpsLocationLimiter } from "../middleware/gpsRateLimit.middleware.js";

const router = Router();

router.post("/", busController.createBus);
router.get("/", busController.getBuses);

// Physical bus seat layout management. Reads are public; every mutation is
// administrative and uses the same shared key as Phase 3 trip writes.
router.post(
  "/:busId/seat-layout/versions",
  requireAdminApiKey,
  seatController.createBusLayoutVersion
);
router.get("/:busId/seats", seatController.getBusSeats);
router.post(
  "/:busId/seats",
  requireAdminApiKey,
  seatController.createBusSeats
);
router.get("/:busId/seats/:seatId", seatController.getBusSeatById);
router.patch(
  "/:busId/seats/:seatId",
  requireAdminApiKey,
  seatController.updateBusSeat
);
router.patch(
  "/:busId/seats/:seatId/status",
  requireAdminApiKey,
  seatController.updateBusSeatStatus
);

router.get("/:id/location", busController.getBusLocation);
router.post(
  "/:id/location",
  requireGpsApiKey,
  gpsLocationLimiter,
  busController.recordBusLocation
);

export default router;
