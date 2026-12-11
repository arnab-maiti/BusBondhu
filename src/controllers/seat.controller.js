import * as seatService from "../services/seat.service.js";

const parsePositiveInt = (value) => {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
};

function parseLayoutVersionQuery(value) {
  if (value === undefined) {
    return { valid: true, value: undefined };
  }

  if (typeof value !== "string" || !/^\d+$/.test(value.trim())) {
    return { valid: false };
  }

  const layoutVersion = Number(value);

  if (!Number.isInteger(layoutVersion) || layoutVersion < 1) {
    return { valid: false };
  }

  return { valid: true, value: layoutVersion };
}

function sendServiceError(res, error, fallbackMessage) {
  if (error?.code === "P2002") {
    return res.status(409).json({
      success: false,
      message:
        "Seat number or position already exists in this layout version",
    });
  }

  if (error?.statusCode) {
    return res.status(error.statusCode).json({
      success: false,
      message: error.message,
    });
  }

  console.error(fallbackMessage, error);

  return res.status(500).json({
    success: false,
    message: fallbackMessage,
  });
}

function extractSeats(body) {
  return Array.isArray(body) ? body : body?.seats;
}

// POST /api/buses/:busId/seats
export async function createBusSeats(req, res) {
  try {
    const busId = parsePositiveInt(req.params.busId);

    if (!busId) {
      return res.status(400).json({
        success: false,
        message: "Invalid bus ID",
      });
    }

    const created = await seatService.createBusSeats(
      busId,
      extractSeats(req.body)
    );

    return res.status(201).json({
      success: true,
      message: "Seats created successfully",
      data: {
        busId,
        layoutVersion: created.layoutVersion,
        totalSeats: created.seats.length,
        seats: created.seats,
      },
    });
  } catch (error) {
    return sendServiceError(
      res,
      error,
      "Failed to create bus seats"
    );
  }
}

// POST /api/buses/:busId/seat-layout/versions
export async function createBusLayoutVersion(req, res) {
  try {
    const busId = parsePositiveInt(req.params.busId);

    if (!busId) {
      return res.status(400).json({
        success: false,
        message: "Invalid bus ID",
      });
    }

    const created = await seatService.createBusLayoutVersion(
      busId,
      extractSeats(req.body)
    );

    return res.status(201).json({
      success: true,
      message: "Seat layout version created successfully",
      data: {
        busId,
        layoutVersion: created.layoutVersion,
        activeLayoutVersion: created.activeLayoutVersion,
        totalSeats: created.seats.length,
        seats: created.seats,
      },
    });
  } catch (error) {
    return sendServiceError(
      res,
      error,
      "Failed to create bus seat layout version"
    );
  }
}

// GET /api/buses/:busId/seats
export async function getBusSeats(req, res) {
  try {
    const busId = parsePositiveInt(req.params.busId);

    if (!busId) {
      return res.status(400).json({
        success: false,
        message: "Invalid bus ID",
      });
    }

    const layoutVersion = parseLayoutVersionQuery(
      req.query.layoutVersion
    );

    if (!layoutVersion.valid) {
      return res.status(400).json({
        success: false,
        message: "Invalid layout version",
      });
    }

    const layout = await seatService.getBusSeatLayout(
      busId,
      layoutVersion.value
    );

    return res.status(200).json({
      success: true,
      data: layout,
    });
  } catch (error) {
    return sendServiceError(
      res,
      error,
      "Failed to retrieve bus seats"
    );
  }
}

// GET /api/buses/:busId/seats/:seatId
export async function getBusSeatById(req, res) {
  try {
    const busId = parsePositiveInt(req.params.busId);
    const seatId = parsePositiveInt(req.params.seatId);

    if (!busId) {
      return res.status(400).json({
        success: false,
        message: "Invalid bus ID",
      });
    }

    if (!seatId) {
      return res.status(400).json({
        success: false,
        message: "Invalid seat ID",
      });
    }

    const seat = await seatService.getBusSeatById(busId, seatId);

    return res.status(200).json({
      success: true,
      data: seat,
    });
  } catch (error) {
    return sendServiceError(
      res,
      error,
      "Failed to retrieve bus seat"
    );
  }
}

// PATCH /api/buses/:busId/seats/:seatId
export async function updateBusSeat(req, res) {
  try {
    const busId = parsePositiveInt(req.params.busId);
    const seatId = parsePositiveInt(req.params.seatId);

    if (!busId) {
      return res.status(400).json({
        success: false,
        message: "Invalid bus ID",
      });
    }

    if (!seatId) {
      return res.status(400).json({
        success: false,
        message: "Invalid seat ID",
      });
    }

    const body = req.body ?? {};

    if (body.isActive !== undefined) {
      return res.status(400).json({
        success: false,
        message:
          "Use the seat status endpoint to change isActive",
      });
    }

    const allowedFields = [
      "seatNumber",
      "rowNumber",
      "columnNumber",
      "deck",
      "seatType",
    ];

    const data = {};

    for (const field of allowedFields) {
      if (body[field] !== undefined) {
        data[field] = body[field];
      }
    }

    if (!Object.keys(data).length) {
      return res.status(400).json({
        success: false,
        message: "At least one valid field is required",
      });
    }

    const seat = await seatService.updateBusSeat(
      busId,
      seatId,
      data
    );

    return res.status(200).json({
      success: true,
      message: "Seat updated successfully",
      data: seat,
    });
  } catch (error) {
    return sendServiceError(res, error, "Failed to update bus seat");
  }
}

// PATCH /api/buses/:busId/seats/:seatId/status
export async function updateBusSeatStatus(req, res) {
  try {
    const busId = parsePositiveInt(req.params.busId);
    const seatId = parsePositiveInt(req.params.seatId);

    if (!busId) {
      return res.status(400).json({
        success: false,
        message: "Invalid bus ID",
      });
    }

    if (!seatId) {
      return res.status(400).json({
        success: false,
        message: "Invalid seat ID",
      });
    }

    const { isActive } = req.body ?? {};

    if (typeof isActive !== "boolean") {
      return res.status(400).json({
        success: false,
        message: "isActive must be a boolean",
      });
    }

    const seat = await seatService.setBusSeatActive(
      busId,
      seatId,
      isActive
    );

    return res.status(200).json({
      success: true,
      message: "Seat status updated successfully",
      data: seat,
    });
  } catch (error) {
    return sendServiceError(
      res,
      error,
      "Failed to update bus seat status"
    );
  }
}

export default {
  createBusSeats,
  createBusLayoutVersion,
  getBusSeats,
  getBusSeatById,
  updateBusSeat,
  updateBusSeatStatus,
};
