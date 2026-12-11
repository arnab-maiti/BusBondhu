import {
  getTripSeatAvailability,
  getTripSeatById,
  getTripSeats,
  initializeTripSeats,
  updateTripSeatStatus,
} from "../services/tripSeat.service.js";
import {
  broadcastSeatAvailabilityUpdated,
  broadcastSeatInventoryInitialized,
} from "../sockets/seat.socket.js";

const parsePositiveInt = (value) => {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
};

function sendServiceError(res, error, fallbackMessage) {
  if (error?.statusCode) {
    return res.status(error.statusCode).json({
      success: false,
      ...(error.appCode ? { code: error.appCode } : {}),
      message: error.message,
    });
  }

  if (error?.code === "P2002") {
    return res.status(409).json({
      success: false,
      code: "INVENTORY_ALREADY_INITIALIZED",
      message: "Trip seat inventory is already initialized",
    });
  }

  console.error(fallbackMessage, error);

  return res.status(500).json({
    success: false,
    message: fallbackMessage,
  });
}

// POST /api/trips/:tripId/seats/initialize
export async function initializeTripSeatsController(req, res) {
  try {
    const tripId = parsePositiveInt(req.params.tripId);

    if (!tripId) {
      return res.status(400).json({
        success: false,
        message: "Invalid trip ID",
      });
    }

    const result = await initializeTripSeats(tripId);

    // Emit only after the inventory transaction has committed.
    broadcastSeatInventoryInitialized(req.app.get("io"), {
      tripId,
      layoutVersion: result.layoutVersion,
      totalSeats: result.summary.totalSeats,
    });

    return res.status(201).json({
      success: true,
      message: "Trip seat inventory initialized successfully",
      data: result,
    });
  } catch (error) {
    return sendServiceError(
      res,
      error,
      "Failed to initialize trip seat inventory"
    );
  }
}

// GET /api/trips/:tripId/seats
export async function getTripSeatsController(req, res) {
  try {
    const tripId = parsePositiveInt(req.params.tripId);

    if (!tripId) {
      return res.status(400).json({
        success: false,
        message: "Invalid trip ID",
      });
    }

    const { seatType, status, deck } = req.query;
    let parsedDeck;

    if (deck !== undefined) {
      if (
        typeof deck !== "string" ||
        !/^\d+$/.test(deck.trim())
      ) {
        return res.status(400).json({
          success: false,
          message: "Invalid deck filter",
        });
      }

      parsedDeck = Number(deck);
    }

    const result = await getTripSeats(tripId, {
      seatType,
      status,
      deck: parsedDeck,
    });

    return res.status(200).json({
      success: true,
      message: "Trip seats fetched successfully",
      data: result,
    });
  } catch (error) {
    return sendServiceError(
      res,
      error,
      "Failed to fetch trip seats"
    );
  }
}

// GET /api/trips/:tripId/seats/availability
export async function getTripSeatAvailabilityController(req, res) {
  try {
    const tripId = parsePositiveInt(req.params.tripId);

    if (!tripId) {
      return res.status(400).json({
        success: false,
        message: "Invalid trip ID",
      });
    }

    const result = await getTripSeatAvailability(tripId);

    return res.status(200).json({
      success: true,
      message: "Trip seat availability fetched successfully",
      data: result,
    });
  } catch (error) {
    return sendServiceError(
      res,
      error,
      "Failed to fetch trip seat availability"
    );
  }
}

// GET /api/trips/:tripId/seats/:seatId
export async function getTripSeatByIdController(req, res) {
  try {
    const tripId = parsePositiveInt(req.params.tripId);
    const seatId = parsePositiveInt(req.params.seatId);

    if (!tripId) {
      return res.status(400).json({
        success: false,
        message: "Invalid trip ID",
      });
    }

    if (!seatId) {
      return res.status(400).json({
        success: false,
        message: "Invalid seat ID",
      });
    }

    const seat = await getTripSeatById(tripId, seatId);

    return res.status(200).json({
      success: true,
      data: seat,
    });
  } catch (error) {
    return sendServiceError(
      res,
      error,
      "Failed to fetch trip seat"
    );
  }
}

// PATCH /api/trips/:tripId/seats/:seatId/status
//
// Administrative operation. Phase 4 only allows AVAILABLE <-> BLOCKED;
// Phase 5 owns LOCKED and BOOKED.
export async function updateTripSeatStatusController(req, res) {
  try {
    const tripId = parsePositiveInt(req.params.tripId);
    const seatId = parsePositiveInt(req.params.seatId);

    if (!tripId) {
      return res.status(400).json({
        success: false,
        message: "Invalid trip ID",
      });
    }

    if (!seatId) {
      return res.status(400).json({
        success: false,
        message: "Invalid seat ID",
      });
    }

    const { status } = req.body ?? {};

    if (typeof status !== "string") {
      return res.status(400).json({
        success: false,
        message: "status is required",
      });
    }

    const seat = await updateTripSeatStatus(
      tripId,
      seatId,
      status,
      {
        actor: req.admin?.actor,
      }
    );

    // Emit only after the status transaction has committed.
    broadcastSeatAvailabilityUpdated(req.app.get("io"), {
      tripId,
      seatId: seat.id,
      seatNumber: seat.seatNumber,
      status: seat.status,
      bookable: seat.bookable,
    });

    return res.status(200).json({
      success: true,
      message: "Trip seat status updated successfully",
      data: seat,
    });
  } catch (error) {
    return sendServiceError(
      res,
      error,
      "Failed to update trip seat status"
    );
  }
}

export default {
  initializeTripSeatsController,
  getTripSeatsController,
  getTripSeatAvailabilityController,
  getTripSeatByIdController,
  updateTripSeatStatusController,
};
