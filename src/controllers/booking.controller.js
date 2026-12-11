import {
  cancelBooking,
  createBooking,
  getBookingById,
  getBookingByReference,
  getBookingForAdmin,
} from "../services/booking.service.js";

const parsePositiveInt = (value) => {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
};

function isConcurrencyError(error) {
  const code = error?.code ?? error?.meta?.code;
  return ["P2034", "40001", "40P01"].includes(code);
}

function sendBookingError(res, error, fallbackMessage) {
  if (error?.statusCode) {
    return res.status(error.statusCode).json({
      success: false,
      message: error.message,
    });
  }

  if (error?.code === "P2002") {
    return res.status(409).json({
      success: false,
      message: "Seat is no longer available",
    });
  }

  if (isConcurrencyError(error)) {
    return res.status(409).json({
      success: false,
      message: "Concurrent booking conflict. Please retry.",
    });
  }

  console.error(fallbackMessage, error);

  return res.status(500).json({
    success: false,
    message: fallbackMessage,
  });
}

// POST /api/trips/:tripId/bookings
export async function createBookingController(req, res) {
  try {
    const tripId = parsePositiveInt(req.params.tripId);

    if (!tripId) {
      return res.status(400).json({
        success: false,
        message: "Invalid trip ID",
      });
    }

    const booking = await createBooking(
      tripId,
      req.body?.seatIds,
      req.passenger.id
    );

    return res.status(201).json({
      success: true,
      message: "Booking created and seats locked",
      data: booking,
    });
  } catch (error) {
    return sendBookingError(
      res,
      error,
      "Failed to create booking"
    );
  }
}

// POST /api/bookings
// Canonical alias for POST /api/trips/:tripId/bookings. Both paths share the
// same service, authentication and locking behavior.
export async function createBookingAliasController(req, res) {
  try {
    const tripId = parsePositiveInt(req.body?.tripId);

    if (!tripId) {
      return res.status(400).json({
        success: false,
        message: "Invalid trip ID",
      });
    }

    const booking = await createBooking(
      tripId,
      req.body?.seatIds,
      req.passenger.id
    );

    return res.status(201).json({
      success: true,
      message: "Booking created and seats locked",
      data: booking,
    });
  } catch (error) {
    return sendBookingError(
      res,
      error,
      "Failed to create booking"
    );
  }
}

// GET /api/bookings/admin/:bookingId
export async function adminGetBookingByIdController(req, res) {
  try {
    const bookingId = parsePositiveInt(req.params.bookingId);

    if (!bookingId) {
      return res.status(400).json({
        success: false,
        message: "Invalid booking ID",
      });
    }

    const booking = await getBookingForAdmin(bookingId);

    return res.status(200).json({
      success: true,
      data: booking,
    });
  } catch (error) {
    return sendBookingError(
      res,
      error,
      "Failed to fetch booking"
    );
  }
}

// GET /api/bookings/:bookingId
export async function getBookingByIdController(req, res) {
  try {
    const bookingId = parsePositiveInt(req.params.bookingId);

    if (!bookingId) {
      return res.status(400).json({
        success: false,
        message: "Invalid booking ID",
      });
    }

    const booking = await getBookingById(bookingId, {
      passengerId: req.passenger.id,
    });

    return res.status(200).json({
      success: true,
      data: booking,
    });
  } catch (error) {
    return sendBookingError(
      res,
      error,
      "Failed to fetch booking"
    );
  }
}

// GET /api/bookings/reference/:bookingReference
export async function getBookingByReferenceController(req, res) {
  try {
    const booking = await getBookingByReference(
      req.params.bookingReference,
      { passengerId: req.passenger.id }
    );

    return res.status(200).json({
      success: true,
      data: booking,
    });
  } catch (error) {
    return sendBookingError(
      res,
      error,
      "Failed to fetch booking"
    );
  }
}

// POST /api/bookings/:bookingId/confirm
export async function confirmBookingController(req, res) {
  const bookingId = parsePositiveInt(req.params.bookingId);

  if (!bookingId) {
    return res.status(400).json({
      success: false,
      message: "Invalid booking ID",
    });
  }

  // Confirmation changes seats to BOOKED and must only follow a trusted
  // backend payment verification. Payment integration is Phase 7.
  return res.status(403).json({
    success: false,
    message:
      "Booking confirmation requires payment verification and is not available through the passenger API",
  });
}

// POST /api/bookings/:bookingId/cancel
export async function cancelBookingController(req, res) {
  try {
    const bookingId = parsePositiveInt(req.params.bookingId);

    if (!bookingId) {
      return res.status(400).json({
        success: false,
        message: "Invalid booking ID",
      });
    }

    const booking = await cancelBooking(bookingId, {
      passengerId: req.passenger.id,
    });

    return res.status(200).json({
      success: true,
      message: "Booking cancelled",
      data: booking,
    });
  } catch (error) {
    return sendBookingError(
      res,
      error,
      "Failed to cancel booking"
    );
  }
}
