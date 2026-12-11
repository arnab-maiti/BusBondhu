import { Router } from "express";
import {
  changePasswordController,
  getMeController,
  getMyBookingsController,
  requestEmailVerificationController,
  requestPhoneVerificationController,
  updateMeController,
} from "../controllers/passenger.controller.js";
import { requireTrustedOrigin } from "../middleware/csrf.middleware.js";
import { requirePassengerAuth } from "../middleware/passengerAuth.middleware.js";
import {
  changePasswordLimiter,
  verificationRequestLimiter,
} from "../middleware/authRateLimit.middleware.js";

const router = Router();

router.use(requirePassengerAuth);

router.get("/me", getMeController);
router.patch("/me", requireTrustedOrigin, updateMeController);
router.get("/me/bookings", getMyBookingsController);
router.post(
  "/me/change-password",
  requireTrustedOrigin,
  changePasswordLimiter,
  changePasswordController
);
router.post(
  "/me/verifications/email",
  requireTrustedOrigin,
  verificationRequestLimiter,
  requestEmailVerificationController
);
router.post(
  "/me/verifications/phone",
  requireTrustedOrigin,
  verificationRequestLimiter,
  requestPhoneVerificationController
);

export default router;
