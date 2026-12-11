import {
  getPassengerProfile,
} from "../services/auth.service.js";
import { listPassengerBookings } from "../services/booking.service.js";
import {
  changePassengerPassword,
  updatePassengerProfile,
} from "../services/passenger.service.js";
import { requestVerification } from "../services/verification.service.js";
import { sendServiceError } from "../utils/errorResponse.js";

// GET /api/passengers/me
export async function getMeController(req, res) {
  try {
    const passenger = await getPassengerProfile(req.passenger.id);

    return res.status(200).json({
      success: true,
      data: passenger,
    });
  } catch (error) {
    return sendServiceError(
      res,
      error,
      "Failed to fetch passenger profile"
    );
  }
}

// PATCH /api/passengers/me
export async function updateMeController(req, res) {
  try {
    const passenger = await updatePassengerProfile(
      req.passenger.id,
      req.body
    );

    return res.status(200).json({
      success: true,
      message: "Passenger profile updated",
      data: passenger,
    });
  } catch (error) {
    return sendServiceError(
      res,
      error,
      "Failed to update passenger profile"
    );
  }
}

// POST /api/passengers/me/change-password
export async function changePasswordController(req, res) {
  try {
    const result = await changePassengerPassword({
      passengerId: req.passenger.id,
      currentSessionId: req.authSessionId,
      currentPassword: req.body?.currentPassword,
      newPassword: req.body?.newPassword,
    });

    return res.status(200).json({
      success: true,
      message: "Password changed successfully",
      data: result,
    });
  } catch (error) {
    return sendServiceError(
      res,
      error,
      "Failed to change password"
    );
  }
}

// GET /api/passengers/me/bookings
export async function getMyBookingsController(req, res) {
  const page = Number(req.query.page ?? 1);
  const limit = Number(req.query.limit ?? 10);

  if (
    !Number.isInteger(page) ||
    page < 1 ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 50
  ) {
    return res.status(400).json({
      success: false,
      message:
        "Page must be positive and limit must be between 1 and 50",
    });
  }

  try {
    const result = await listPassengerBookings(req.passenger.id, {
      page,
      limit,
      status: req.query.status,
      journeyDate: req.query.journeyDate,
    });

    return res.status(200).json({
      success: true,
      data: result,
    });
  } catch (error) {
    return sendServiceError(
      res,
      error,
      "Failed to fetch passenger bookings"
    );
  }
}

async function requestVerificationController(req, res, channel) {
  try {
    const result = await requestVerification(req.passenger.id, channel);
    const data = {
      channel: result.channel,
      deliveryConfigured: result.deliveryConfigured,
      delivered: result.delivered,
    };

    if (result.alreadyVerified) {
      data.alreadyVerified = true;
    } else {
      data.requested = true;
    }

    // Test-only affordance. Never exposed in development or production.
    if (result.tokenForTest) {
      data.verificationToken = result.tokenForTest;
    }

    const message = channel === "PHONE"
      ? "Phone verification requested, but SMS delivery is not configured. No SMS was sent."
      : result.deliveryConfigured
        ? "Verification requested. If delivery succeeds, check your email."
        : "Verification requested, but email delivery is not configured. No email was sent.";

    return res.status(200).json({
      success: true,
      message,
      data,
    });
  } catch (error) {
    return sendServiceError(
      res,
      error,
      "Failed to request verification"
    );
  }
}

// POST /api/passengers/me/verifications/email
export async function requestEmailVerificationController(req, res) {
  return requestVerificationController(req, res, "EMAIL");
}

// POST /api/passengers/me/verifications/phone
export async function requestPhoneVerificationController(req, res) {
  return requestVerificationController(req, res, "PHONE");
}
