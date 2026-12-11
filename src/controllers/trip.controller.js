import {
  createTrip,
  getTrips,
  getTripById,
  updateTrip,
  cancelTrip,
} from "../services/trip.service.js";

const POSITIVE_INTEGER_PATTERN = /^\d+$/;
const MAX_PAGE = 100000;
const MAX_LIMIT = 100;
const TRIP_STATUSES = new Set([
  "SCHEDULED",
  "BOARDING",
  "DEPARTED",
  "COMPLETED",
  "CANCELLED",
  "DELAYED",
]);
const TRIP_UPDATE_FIELDS = new Set([
  "busId",
  "routeId",
  "journeyDate",
  "departureTime",
  "arrivalTime",
]);

function parsePositiveInteger(value) {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }

  if (typeof value !== "string" || !POSITIVE_INTEGER_PATTERN.test(value)) {
    return null;
  }

  const parsed = Number(value);

  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function parsePagination(query) {
  const page =
    query.page === undefined ? 1 : parsePositiveInteger(query.page);
  const limit =
    query.limit === undefined ? 20 : parsePositiveInteger(query.limit);

  if (
    page === null ||
    limit === null ||
    page > MAX_PAGE ||
    limit > MAX_LIMIT
  ) {
    return null;
  }

  return { page, limit };
}

function parseBody(value) {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value
    : {};
}

function respondWithServiceError(res, error, fallbackMessage) {
  if (
    Number.isInteger(error?.statusCode) &&
    error.statusCode >= 400 &&
    error.statusCode < 500
  ) {
    return res.status(error.statusCode).json({
      success: false,
      message: error.message,
    });
  }

  if (process.env.NODE_ENV !== "test") {
    console.error(fallbackMessage, error);
  }

  return res.status(500).json({
    success: false,
    message: fallbackMessage,
  });
}

export async function createTripController(req, res) {
  try {
    const body = parseBody(req.body);
    const { journeyDate, departureTime, arrivalTime } = body;
    const busId = parsePositiveInteger(body.busId);
    const routeId = parsePositiveInteger(body.routeId);

    if (
      !busId ||
      !routeId ||
      journeyDate === undefined ||
      departureTime === undefined ||
      arrivalTime === undefined
    ) {
      return res.status(400).json({
        success: false,
        message:
          "All trip fields are required and IDs must be positive integers",
      });
    }

    const trip = await createTrip({
      busId,
      routeId,
      journeyDate,
      departureTime,
      arrivalTime,
    });

    return res.status(201).json({
      success: true,
      message: "Trip created successfully",
      data: trip,
    });
  } catch (error) {
    return respondWithServiceError(
      res,
      error,
      "Failed to create trip"
    );
  }
}

export async function getTripsController(req, res) {
  try {
    const pagination = parsePagination(req.query);

    if (!pagination) {
      return res.status(400).json({
        success: false,
        message: "Invalid pagination parameters",
      });
    }

    const { journeyDate, status } = req.query;
    const busId =
      req.query.busId === undefined
        ? undefined
        : parsePositiveInteger(req.query.busId);
    const routeId =
      req.query.routeId === undefined
        ? undefined
        : parsePositiveInteger(req.query.routeId);
    const operatorId =
      req.query.operatorId === undefined
        ? undefined
        : parsePositiveInteger(req.query.operatorId);

    if (busId === null || routeId === null || operatorId === null) {
      return res.status(400).json({
        success: false,
        message: "Invalid filter ID",
      });
    }

    if (
      status !== undefined &&
      (typeof status !== "string" || !TRIP_STATUSES.has(status))
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid trip status",
      });
    }

    const result = await getTrips({
      page: pagination.page,
      limit: pagination.limit,
      journeyDate,
      busId,
      routeId,
      operatorId,
      status,
    });

    return res.status(200).json({
      success: true,
      message: "Trips fetched successfully",
      ...result,
    });
  } catch (error) {
    // Invalid journeyDate/filter values must remain 400 responses instead of
    // being converted into a generic 500.
    return respondWithServiceError(
      res,
      error,
      "Failed to fetch trips"
    );
  }
}

export async function getTripByIdController(req, res) {
  try {
    const tripId = parsePositiveInteger(req.params.id);

    if (!tripId) {
      return res.status(400).json({
        success: false,
        message: "Invalid trip ID",
      });
    }

    const trip = await getTripById(tripId);

    if (!trip) {
      return res.status(404).json({
        success: false,
        message: "Trip not found",
      });
    }

    return res.status(200).json({
      success: true,
      data: trip,
    });
  } catch (error) {
    return respondWithServiceError(res, error, "Failed to fetch trip");
  }
}

export async function updateTripController(req, res) {
  try {
    const tripId = parsePositiveInteger(req.params.id);

    if (!tripId) {
      return res.status(400).json({
        success: false,
        message: "Invalid trip ID",
      });
    }

    const body = parseBody(req.body);
    const unknownFields = Object.keys(body).filter(
      (field) => !TRIP_UPDATE_FIELDS.has(field)
    );

    if (unknownFields.length > 0) {
      return res.status(400).json({
        success: false,
        message: `Invalid field(s): ${unknownFields.join(", ")}`,
      });
    }

    const data = {};

    for (const field of TRIP_UPDATE_FIELDS) {
      if (body[field] !== undefined) {
        data[field] = body[field];
      }
    }

    if (Object.keys(data).length === 0) {
      return res.status(400).json({
        success: false,
        message: "At least one valid field is required",
      });
    }

    for (const field of ["busId", "routeId"]) {
      if (data[field] !== undefined) {
        const parsed = parsePositiveInteger(data[field]);

        if (!parsed) {
          return res.status(400).json({
            success: false,
            message: `Invalid ${field}`,
          });
        }

        data[field] = parsed;
      }
    }

    const trip = await updateTrip(tripId, data);

    if (!trip) {
      return res.status(404).json({
        success: false,
        message: "Trip not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Trip updated successfully",
      data: trip,
    });
  } catch (error) {
    return respondWithServiceError(
      res,
      error,
      "Failed to update trip"
    );
  }
}

export async function cancelTripController(req, res) {
  try {
    const tripId = parsePositiveInteger(req.params.id);

    if (!tripId) {
      return res.status(400).json({
        success: false,
        message: "Invalid trip ID",
      });
    }

    const trip = await cancelTrip(tripId);

    if (!trip) {
      return res.status(404).json({
        success: false,
        message: "Trip not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Trip cancelled successfully",
      data: trip,
    });
  } catch (error) {
    return respondWithServiceError(
      res,
      error,
      "Failed to cancel trip"
    );
  }
}
