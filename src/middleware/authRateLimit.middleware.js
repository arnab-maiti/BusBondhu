import rateLimit from "express-rate-limit";
import { getAuthConfig } from "../utils/authConfig.js";
import { PasswordChangeRateLimitStore } from "./passwordChangeRateLimit.store.js";

const isTestEnvironment = process.env.NODE_ENV === "test";
const CHANGE_PASSWORD_WINDOW_MS = 15 * 60 * 1000;
const passwordChangeRateLimitStore = new PasswordChangeRateLimitStore();

function createLimiter({ windowMs, limit, message, skipSuccessfulRequests }) {
  return rateLimit({
    windowMs,
    limit: isTestEnvironment ? 10_000 : limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    skipSuccessfulRequests: Boolean(skipSuccessfulRequests),
    message: {
      success: false,
      message,
    },
  });
}

export const registrationLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  message: "Too many registration attempts. Please try again later.",
});

export const loginLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  // Only failed attempts count, avoiding a permanent lockout for a legitimate
  // user who logs in successfully many times from the same address.
  skipSuccessfulRequests: true,
  message: "Too many login attempts. Please try again later.",
});

export const refreshLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  message: "Too many refresh attempts. Please try again later.",
});

export const passwordResetRequestLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  message: "Too many password reset requests. Please try again later.",
});

export const passwordResetSubmitLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  message: "Too many password reset attempts. Please try again later.",
});

export const verificationRequestLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  message: "Too many verification requests. Please try again later.",
});

export const verificationSubmitLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  message: "Too many verification attempts. Please try again later.",
});

// Authenticated change-password attempts use a shared PostgreSQL counter so
// concurrent requests and multiple Node processes cannot bypass the limit.
// This limiter is mounted after authentication and origin validation.
export const changePasswordLimiter = rateLimit({
  windowMs: CHANGE_PASSWORD_WINDOW_MS,
  // Read lazily: server.js loads dotenv after static imports are evaluated.
  limit: () => getAuthConfig().changePasswordRateLimit,
  keyGenerator: (req) =>
    `password-change:${req.passenger?.id ?? "unauthenticated"}`,
  store: passwordChangeRateLimitStore,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  identifier: "change-password",
  skipSuccessfulRequests: true,
  // Validation errors (400) are not current-password guesses. Only 401 and
  // 429 responses consume the failed-attempt budget.
  requestWasSuccessful: (req, res) =>
    res.statusCode < 400 || res.statusCode === 400,
  passOnStoreError: false,
  message: {
    success: false,
    message: "Too many change-password attempts. Please try again later.",
  },
});
