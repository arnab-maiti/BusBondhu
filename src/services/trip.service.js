import { prisma } from "../config/database.js";

const KOLKATA_TIME_ZONE = "Asia/Kolkata";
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
const NON_UPDATABLE_STATUSES = new Set([
  "DEPARTED",
  "COMPLETED",
  "CANCELLED",
]);
const TRIP_UPDATE_FIELDS = new Set([
  "busId",
  "routeId",
  "journeyDate",
  "departureTime",
  "arrivalTime",
]);

// Require a full ISO-8601 date-time with an explicit timezone.
const ISO_DATE_TIME_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/i;

function createServiceError(message, statusCode) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function validatePositiveId(value, fieldName) {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw createServiceError(`${fieldName} must be a positive integer`, 400);
  }

  return value;
}

function validatePagination(page, limit) {
  if (!Number.isSafeInteger(page) || page < 1 || page > MAX_PAGE) {
    throw createServiceError("Invalid pagination parameters", 400);
  }

  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    throw createServiceError("Invalid pagination parameters", 400);
  }

  const offset = (page - 1) * limit;

  if (!Number.isSafeInteger(offset)) {
    throw createServiceError("Invalid pagination parameters", 400);
  }

  return offset;
}

function validateStatusFilter(status) {
  if (status !== undefined && !TRIP_STATUSES.has(status)) {
    throw createServiceError("Invalid trip status", 400);
  }
}

// Store journeyDate as UTC midnight: YYYY-MM-DD.
function parseJourneyDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw createServiceError(
      "journeyDate must use YYYY-MM-DD format",
      400
    );
  }

  const date = new Date(`${value}T00:00:00.000Z`);

  if (
    Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  ) {
    throw createServiceError("Invalid journey date", 400);
  }

  return date;
}

function parseDateTime(value, fieldName) {
  if (typeof value !== "string" || !value.trim()) {
    throw createServiceError(`${fieldName} is required`, 400);
  }

  if (!ISO_DATE_TIME_PATTERN.test(value)) {
    throw createServiceError(
      `${fieldName} must be an ISO-8601 timestamp with an explicit timezone, e.g. +05:30`,
      400
    );
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    throw createServiceError(`Invalid ${fieldName}`, 400);
  }

  return date;
}

// journeyDate represents the calendar date in Kolkata.
function validateJourneyDateMatchesDeparture(journeyDate, departureTime) {
  const departureDate = departureTime.toLocaleDateString("en-CA", {
    timeZone: KOLKATA_TIME_ZONE,
  });

  if (journeyDate.toISOString().slice(0, 10) !== departureDate) {
    throw createServiceError(
      "Journey date must match departure date in Asia/Kolkata",
      400
    );
  }
}

function validateTripTimes(journeyDate, departureTime, arrivalTime) {
  if (departureTime >= arrivalTime) {
    throw createServiceError("Arrival must be after departure", 400);
  }

  validateJourneyDateMatchesDeparture(journeyDate, departureTime);
}

async function lockBus(tx, busId) {
  const result = await tx.$queryRaw`
    SELECT "id"
    FROM "Bus"
    WHERE "id" = ${busId}
    FOR UPDATE
  `;

  if (result.length === 0) {
    throw createServiceError("Bus not found", 404);
  }
}

async function validateBusAndRoute(tx, busId, routeId) {
  const bus = await tx.bus.findUnique({
    where: { id: busId },
    select: { id: true, operatorId: true },
  });
  const route = await tx.route.findUnique({
    where: { id: routeId },
    select: {
      id: true,
      operatorId: true,
      isActive: true,
    },
  });

  if (!bus) {
    throw createServiceError("Bus not found", 404);
  }

  if (!route) {
    throw createServiceError("Route not found", 404);
  }

  if (!route.isActive) {
    throw createServiceError("Route is inactive", 400);
  }

  if (bus.operatorId !== route.operatorId) {
    throw createServiceError(
      "Bus and route operators do not match",
      400
    );
  }

  return { bus, route };
}

async function findBusTripConflict(
  tx,
  busId,
  departureTime,
  arrivalTime,
  excludeTripId
) {
  return tx.trip.findFirst({
    where: {
      busId,
      ...(excludeTripId !== undefined && {
        id: { not: excludeTripId },
      }),
      status: { not: "CANCELLED" },
      departureTime: { lt: arrivalTime },
      arrivalTime: { gt: departureTime },
    },
    select: { id: true },
  });
}

async function assertReassignmentAllowed(
  tx,
  existingTrip,
  nextBusId,
  nextRouteId
) {
  const busChanged = nextBusId !== existingTrip.busId;
  const routeChanged = nextRouteId !== existingTrip.routeId;

  if (!busChanged && !routeChanged) {
    return;
  }

  // Booking creation locks the Trip row, so holding that lock here prevents
  // inventory from appearing while a bus/route reassignment is committed.
  // Queries run sequentially because an interactive transaction uses one
  // database connection.
  let bookingCount;

  if (busChanged) {
    const tripSeatCount = await tx.tripSeat.count({
      where: { tripId: existingTrip.id },
    });
    bookingCount = await tx.booking.count({
      where: { tripId: existingTrip.id },
    });

    if (tripSeatCount > 0 || bookingCount > 0) {
      throw createServiceError(
        "Trip bus cannot be changed after seat inventory or bookings exist",
        409
      );
    }
  }

  if (routeChanged) {
    if (bookingCount === undefined) {
      bookingCount = await tx.booking.count({
        where: { tripId: existingTrip.id },
      });
    }

    if (bookingCount > 0) {
      throw createServiceError(
        "Trip route cannot be changed after bookings exist",
        409
      );
    }
  }
}

function getErrorCode(error) {
  return error?.code ?? error?.meta?.code;
}

function isExclusionConstraintViolation(error) {
  return (
    getErrorCode(error) === "23P01" ||
    /exclusion constraint/i.test(String(error?.message ?? ""))
  );
}

function isCheckConstraintViolation(error) {
  return (
    getErrorCode(error) === "23514" ||
    /check constraint/i.test(String(error?.message ?? ""))
  );
}

async function runTripTransaction(work) {
  try {
    return await prisma.$transaction(work, {
      maxWait: 5000,
      timeout: 10000,
    });
  } catch (error) {
    // The database exclusion constraint is a final safety net behind the
    // row-lock and conflict check performed by the service.
    if (isExclusionConstraintViolation(error)) {
      throw createServiceError(
        "Bus already has a conflicting trip",
        409
      );
    }

    if (isCheckConstraintViolation(error)) {
      throw createServiceError("Invalid trip schedule", 400);
    }

    throw error;
  }
}

// Create a new trip.
export async function createTrip({
  busId,
  routeId,
  journeyDate,
  departureTime,
  arrivalTime,
}) {
  validatePositiveId(busId, "busId");
  validatePositiveId(routeId, "routeId");

  const date = parseJourneyDate(journeyDate);
  const start = parseDateTime(departureTime, "departureTime");
  const end = parseDateTime(arrivalTime, "arrivalTime");

  validateTripTimes(date, start, end);

  return runTripTransaction(async (tx) => {
    // Every trip creation for this bus must acquire this lock.
    await lockBus(tx, busId);

    await validateBusAndRoute(tx, busId, routeId);

    const conflict = await findBusTripConflict(
      tx,
      busId,
      start,
      end
    );

    if (conflict) {
      throw createServiceError(
        "Bus already has a conflicting trip",
        409
      );
    }

    return tx.trip.create({
      data: {
        busId,
        routeId,
        journeyDate: date,
        departureTime: start,
        arrivalTime: end,
      },
      include: {
        bus: {
          select: {
            id: true,
            busNumber: true,
          },
        },
        route: {
          select: {
            id: true,
            name: true,
            code: true,
          },
        },
      },
    });
  });
}

// Get trips with pagination and filters.
export async function getTrips({
  page = 1,
  limit = 20,
  journeyDate,
  busId,
  routeId,
  operatorId,
  status,
}) {
  const offset = validatePagination(page, limit);

  validateStatusFilter(status);

  if (busId !== undefined) {
    validatePositiveId(busId, "busId");
  }

  if (routeId !== undefined) {
    validatePositiveId(routeId, "routeId");
  }

  if (operatorId !== undefined) {
    validatePositiveId(operatorId, "operatorId");
  }

  const date =
    journeyDate === undefined ? null : parseJourneyDate(journeyDate);

  const where = {
    ...(date && {
      journeyDate: {
        gte: date,
        lt: new Date(date.getTime() + 86400000),
      },
    }),
    ...(busId !== undefined && { busId }),
    ...(routeId !== undefined && { routeId }),
    ...(operatorId !== undefined && {
      route: { operatorId },
    }),
    ...(status !== undefined && { status }),
  };

  const [trips, total] = await prisma.$transaction([
    prisma.trip.findMany({
      where,
      skip: offset,
      take: limit,
      orderBy: [
        { journeyDate: "asc" },
        { departureTime: "asc" },
        { id: "asc" },
      ],
      include: {
        bus: {
          select: {
            id: true,
            busNumber: true,
          },
        },
        route: {
          select: {
            id: true,
            name: true,
            code: true,
            operator: {
              select: {
                id: true,
                name: true,
              },
            },
          },
        },
      },
    }),
    prisma.trip.count({ where }),
  ]);

  return {
    trips,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
  };
}

// Get a single trip by ID.
export async function getTripById(tripId) {
  validatePositiveId(tripId, "tripId");

  return prisma.trip.findUnique({
    where: { id: tripId },
    include: {
      bus: {
        select: {
          id: true,
          busNumber: true,
        },
      },
      route: {
        include: {
          operator: {
            select: {
              id: true,
              name: true,
            },
          },
          stops: {
            orderBy: { sequence: "asc" },
            include: {
              stop: true,
            },
          },
        },
      },
    },
  });
}

// Update an existing trip safely.
export async function updateTrip(tripId, data) {
  validatePositiveId(tripId, "tripId");

  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw createServiceError("Invalid trip update", 400);
  }

  const providedFields = Object.keys(data).filter(
    (field) => data[field] !== undefined
  );

  if (providedFields.length === 0) {
    throw createServiceError(
      "At least one valid field is required",
      400
    );
  }

  const invalidFields = providedFields.filter(
    (field) => !TRIP_UPDATE_FIELDS.has(field)
  );

  if (invalidFields.length > 0) {
    throw createServiceError(
      `Invalid field(s): ${invalidFields.join(", ")}`,
      400
    );
  }

  return runTripTransaction(async (tx) => {
    // Lock the trip first to serialize concurrent updates and booking
    // creation for this trip.
    const lockedTrip = await tx.$queryRaw`
      SELECT "id"
      FROM "Trip"
      WHERE "id" = ${tripId}
      FOR UPDATE
    `;

    if (lockedTrip.length === 0) {
      return null;
    }

    const existing = await tx.trip.findUnique({
      where: { id: tripId },
    });

    if (!existing) {
      return null;
    }

    if (NON_UPDATABLE_STATUSES.has(existing.status)) {
      throw createServiceError("This trip cannot be updated", 400);
    }

    const busId =
      data.busId !== undefined
        ? validatePositiveId(data.busId, "busId")
        : existing.busId;
    const routeId =
      data.routeId !== undefined
        ? validatePositiveId(data.routeId, "routeId")
        : existing.routeId;

    const departureTime =
      data.departureTime !== undefined
        ? parseDateTime(data.departureTime, "departureTime")
        : existing.departureTime;

    const arrivalTime =
      data.arrivalTime !== undefined
        ? parseDateTime(data.arrivalTime, "arrivalTime")
        : existing.arrivalTime;

    const journeyDate =
      data.journeyDate !== undefined
        ? parseJourneyDate(data.journeyDate)
        : existing.journeyDate;

    validateTripTimes(journeyDate, departureTime, arrivalTime);

    await assertReassignmentAllowed(
      tx,
      existing,
      busId,
      routeId
    );

    // Lock the target bus before checking conflicts.
    await lockBus(tx, busId);

    await validateBusAndRoute(tx, busId, routeId);

    const conflict = await findBusTripConflict(
      tx,
      busId,
      departureTime,
      arrivalTime,
      tripId
    );

    if (conflict) {
      throw createServiceError(
        "Bus already has a conflicting trip",
        409
      );
    }

    return tx.trip.update({
      where: { id: tripId },
      data: {
        busId,
        routeId,
        journeyDate,
        departureTime,
        arrivalTime,
      },
      include: {
        bus: {
          select: {
            id: true,
            busNumber: true,
          },
        },
        route: {
          select: {
            id: true,
            name: true,
            code: true,
          },
        },
      },
    });
  });
}

// Cancel a trip safely.
export async function cancelTrip(tripId) {
  validatePositiveId(tripId, "tripId");

  return runTripTransaction(async (tx) => {
    const lockedTrip = await tx.$queryRaw`
      SELECT "id"
      FROM "Trip"
      WHERE "id" = ${tripId}
      FOR UPDATE
    `;

    if (lockedTrip.length === 0) {
      return null;
    }

    const trip = await tx.trip.findUnique({
      where: { id: tripId },
    });

    if (!trip) {
      return null;
    }

    if (
      trip.status === "DEPARTED" ||
      trip.status === "COMPLETED"
    ) {
      throw createServiceError(
        "Departed or completed trip cannot be cancelled",
        400
      );
    }

    if (trip.status === "CANCELLED") {
      return trip;
    }

    return tx.trip.update({
      where: { id: tripId },
      data: { status: "CANCELLED" },
    });
  });
}
