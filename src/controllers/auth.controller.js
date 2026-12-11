import {
  loginPassenger,
  logoutAllSessions,
  logoutPassenger,
  refreshSession,
  registerPassenger,
  requestPasswordReset,
  resetPassword,
} from "../services/auth.service.js";
import { verifyPassengerToken } from "../services/verification.service.js";
import {
  clearRefreshCookie,
  readRefreshCookie,
  setRefreshCookie,
} from "../utils/authCookies.js";
import { sendServiceError } from "../utils/errorResponse.js";

function sendAuthSuccess(res, statusCode, message, result) {
  const { refreshToken, ...data } = result;

  if (refreshToken) {
    setRefreshCookie(res, refreshToken);
  }

  return res.status(statusCode).json({
    success: true,
    message,
    data,
  });
}

// POST /api/auth/register
export async function registerController(req, res) {
  try {
    const data = await registerPassenger(req.body ?? {});

    return sendAuthSuccess(res, 201, "Passenger registered", data);
  } catch (error) {
    return sendServiceError(
      res,
      error,
      "Failed to register passenger"
    );
  }
}

// POST /api/auth/login
export async function loginController(req, res) {
  try {
    const data = await loginPassenger(req.body ?? {});

    return sendAuthSuccess(res, 200, "Login successful", data);
  } catch (error) {
    return sendServiceError(res, error, "Failed to log in");
  }
}

// POST /api/auth/refresh
export async function refreshController(req, res) {
  try {
    const data = await refreshSession(readRefreshCookie(req));

    return sendAuthSuccess(res, 200, "Session refreshed", data);
  } catch (error) {
    clearRefreshCookie(res);
    return sendServiceError(
      res,
      error,
      "Failed to refresh session"
    );
  }
}

// POST /api/auth/logout
export async function logoutController(req, res) {
  try {
    await logoutPassenger(readRefreshCookie(req));
    clearRefreshCookie(res);

    return res.status(200).json({
      success: true,
      message: "Logged out",
    });
  } catch (error) {
    clearRefreshCookie(res);
    return sendServiceError(res, error, "Failed to log out");
  }
}

// POST /api/auth/logout-all
export async function logoutAllController(req, res) {
  try {
    const result = await logoutAllSessions(req.passenger.id);
    clearRefreshCookie(res);

    return res.status(200).json({
      success: true,
      message: "Logged out from all sessions",
      data: result,
    });
  } catch (error) {
    return sendServiceError(
      res,
      error,
      "Failed to log out from all sessions"
    );
  }
}

// POST /api/auth/forgot-password
export async function forgotPasswordController(req, res) {
  try {
    const result = await requestPasswordReset(req.body?.email);
    const data = {
      accepted: true,
      deliveryConfigured: result.deliveryConfigured,
    };

    // Test-only affordance. Never exposed in development or production.
    if (result.tokenForTest) {
      data.resetToken = result.tokenForTest;
    }

    return res.status(200).json({
      success: true,
      message: result.deliveryConfigured
        ? "If the account exists, password reset instructions will be sent."
        : "Password reset request accepted, but email delivery is not configured. No email was sent.",
      data,
    });
  } catch (error) {
    return sendServiceError(
      res,
      error,
      "Failed to request password reset"
    );
  }
}

// POST /api/auth/reset-password
export async function resetPasswordController(req, res) {
  try {
    await resetPassword({
      token: req.body?.token,
      newPassword: req.body?.newPassword,
    });
    clearRefreshCookie(res);

    return res.status(200).json({
      success: true,
      message: "Password reset successful",
    });
  } catch (error) {
    return sendServiceError(
      res,
      error,
      "Failed to reset password"
    );
  }
}

async function verifyController(req, res, channel) {
  try {
    const data = await verifyPassengerToken({
      token: req.body?.token,
      channel,
    });

    return res.status(200).json({
      success: true,
      message:
        channel === "EMAIL"
          ? "Email verified"
          : "Phone number verified",
      data,
    });
  } catch (error) {
    return sendServiceError(
      res,
      error,
      "Failed to verify token"
    );
  }
}

// POST /api/auth/verify-email
export async function verifyEmailController(req, res) {
  return verifyController(req, res, "EMAIL");
}

// POST /api/auth/verify-phone
export async function verifyPhoneController(req, res) {
  return verifyController(req, res, "PHONE");
}
