import { Router } from "express";
import {
  forgotPasswordController,
  loginController,
  logoutAllController,
  logoutController,
  refreshController,
  registerController,
  resetPasswordController,
  verifyEmailController,
  verifyPhoneController,
} from "../controllers/auth.controller.js";
import { requireTrustedOrigin } from "../middleware/csrf.middleware.js";
import { requirePassengerAuth } from "../middleware/passengerAuth.middleware.js";
import {
  loginLimiter,
  passwordResetRequestLimiter,
  passwordResetSubmitLimiter,
  refreshLimiter,
  registrationLimiter,
  verificationSubmitLimiter,
} from "../middleware/authRateLimit.middleware.js";

const router = Router();

// Every state-changing auth request is origin-checked before it can touch a
// refresh cookie. Non-browser clients that omit Origin/Referer are unaffected.
router.use(requireTrustedOrigin);

router.post("/register", registrationLimiter, registerController);
router.post("/login", loginLimiter, loginController);
router.post("/refresh", refreshLimiter, refreshController);
router.post("/logout", logoutController);
router.post("/logout-all", requirePassengerAuth, logoutAllController);
router.post(
  "/forgot-password",
  passwordResetRequestLimiter,
  forgotPasswordController
);
router.post(
  "/reset-password",
  passwordResetSubmitLimiter,
  resetPasswordController
);
router.post(
  "/verify-email",
  verificationSubmitLimiter,
  verifyEmailController
);
router.post(
  "/verify-phone",
  verificationSubmitLimiter,
  verifyPhoneController
);

export default router;
