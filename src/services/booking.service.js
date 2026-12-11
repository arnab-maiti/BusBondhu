import { randomBytes } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../config/database.js";
import {
  emitSeatAvailabilityUpdates,
} from "../sockets/seatEvents.js";
import {
  getBookingConfig,
  MAX_SEATS_PER_BOOKING,
} from "../utils/bookingConfig.js";
import {
  createRefundForBooking,
  findBookingRefund,
  mapRefund,
  requestRefund,
} from "./refund.service.js";

// DELAYED trips are still operationally bookable. Phase 4 allows seat
// management in the same state.
const BOOKABLE_TRIP_STATUSES = new Set([
  "SCHEDULED",
  "BOARDING",
  "DELAYED",
]);

const tripSelect = {
  id: true,
  busId: true,
  routeId: true,
  journeyDate: true,
  departureTime: true,
  arrivalTime: true,
  status: true,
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
};

const busSeatSelect = {
  id: true,
  seatNumber: true,
  rowNumber: true,
  columnNumber: true,
  deck: true,
  seatType: true,
  isActive: true,
};

const bookingInclude = {
  trip: {
    select: tripSelect,
  },
  seats: {
    include: {
      tripSeat: {
        include: {
          busSeat: {
            select: busSeatSelect,
          },
        },
      },
    },
  },
};

const bookingAdminInclude = {
  ...bookingInclude,
  statusAudits: {
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  },
};

function createServiceError(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function isConcurrencyError(error) {
  const code = error?.code ?? error?.meta?.code;

  return ["P2034", "40001", "40P01"].includes(code);
}

function isBookingReferenceConflict(error) {
  return (
    error?.code === "P2002" &&
    Array.isArray(error?.meta?.target) &&
    error.meta.target.includes("bookingReference")
  );
}

async function runTransaction(work) {
  let lastError;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return await prisma.$transaction(work, {
        maxWait: 5000,
        timeout: 15000,
      });
    } catch (error) {
      lastError = error;

      if (
        attempt === 0 &&
        !error?.statusCode &&
        isConcurrencyError(error)
      ) {
        continue;
      }

      throw error;
    }
  }

  throw lastError;
}

function formatMoney(value) {
  if (value === null || value === undefined) {
    return null;
  }

  return new Prisma.Decimal(value).toFixed(2);
}

async function recordBookingStatusAudit(
  tx,
  { bookingId, previousStatus, newStatus, actor, reason }
) {
  await tx.bookingStatusAudit.create({
    data: {
      bookingId,
      previousStatus: previousStatus ?? null,
      newStatus,
      actor,
      reason: reason ?? null,
    },
  });
}

async function buildSeatAvailabilityEvents(
  tx,
  tripId,
  tripSeatIds,
  status,
  updatedAt
) {
  if (tripSeatIds.length === 0) {
    return [];
  }

  const rows = await tx.tripSeat.findMany({
    where: {
      tripId,
      id: { in: tripSeatIds },
    },
    select: {
      id: true,
      busSeat: {
        select: {
          seatNumber: true,
          isActive: true,
        },
      },
    },
  });

  return rows.map((row) => ({
    tripId,
    seatId: row.id,
    seatNumber: row.busSeat.seatNumber,
    status,
    bookable: status === "AVAILABLE" && row.busSeat.isActive,
    updatedAt,
  }));
}

function parseJourneyDateRange(value) {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }

  if (typeof value !== "string") {
    throw createServiceError(
      "journeyDate must be a valid YYYY-MM-DD date",
      400
    );
  }

  const trimmed = value.trim();

  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    throw createServiceError(
      "journeyDate must be a valid YYYY-MM-DD date",
      400
    );
  }

  const [year, month, day] = trimmed.split("-").map(Number);
  const start = new Date(Date.UTC(year, month - 1, day));

  if (
    start.getUTCFullYear() !== year ||
    start.getUTCMonth() !== month - 1 ||
    start.getUTCDate() !== day
  ) {
    throw createServiceError(
      "journeyDate must be a valid YYYY-MM-DD date",
      400
    );
  }

  return {
    gte: start,
    lt: new Date(start.getTime() + 24 * 60 * 60 * 1000),
  };
}

function isPendingExpired(booking, now) {
  return (
    booking?.status === "PENDING" &&
    booking.expiresAt instanceof Date &&
    booking.expiresAt.getTime() <= now.getTime()
  );
}

// Detail and reference reads must not expose a stale PENDING lock after its
// expiry. The transaction re-checks under row locks so a concurrent confirm
// can never be overwritten by the read path.
async function expireBookingIfNeeded(
  bookingId,
  { now = new Date() } = {}
) {
  const candidate = await prisma.booking.findUnique({
    where: { id: bookingId },
    select: {
      id: true,
      tripId: true,
      status: true,
      expiresAt: true,
    },
  });

  if (!candidate || !isPendingExpired(candidate, now)) {
    return [];
  }

  const events = await runTransaction(async (tx) => {
    const trip = await lockTrip(tx, candidate.tripId);

    await lockBookingRow(tx, bookingId);

    const current = await tx.booking.findUnique({
      where: { id: bookingId },
      select: {
        status: true,
        expiresAt: true,
      },
    });

    if (!current || !isPendingExpired(current, now)) {
      return [];
    }

    const releasedSeatIds = await releaseBookingSeats(
      tx,
      bookingId,
      trip.id,
      "LOCKED",
      "AVAILABLE",
      { allowEmpty: true }
    );

    await tx.booking.update({
      where: { id: bookingId },
      data: { status: "EXPIRED" },
    });

    await recordBookingStatusAudit(tx, {
      bookingId,
      previousStatus: "PENDING",
      newStatus: "EXPIRED",
      actor: "system:expiration",
      reason: "Booking lock expired",
    });

    return buildSeatAvailabilityEvents(
      tx,
      trip.id,
      releasedSeatIds,
      "AVAILABLE",
      now.toISOString()
    );
  });

  emitSeatAvailabilityUpdates(events);

  return events;
}

function compareBookingSeats(a, b) {
  return (
    a.tripSeat.busSeat.deck - b.tripSeat.busSeat.deck ||
    a.tripSeat.busSeat.rowNumber - b.tripSeat.busSeat.rowNumber ||
    a.tripSeat.busSeat.columnNumber - b.tripSeat.busSeat.columnNumber ||
    a.tripSeat.busSeat.seatNumber.localeCompare(
      b.tripSeat.busSeat.seatNumber
    )
  );
}

function mapBooking(booking) {
  const seats = [...(booking.seats ?? [])]
    .sort(compareBookingSeats)
    .map((bookingSeat) => ({
      id: bookingSeat.id,
      tripSeatId: bookingSeat.tripSeatId,
      seatPrice: formatMoney(bookingSeat.seatPrice),
      isActive: bookingSeat.isActive,
      status: bookingSeat.tripSeat.status,
      seatId: bookingSeat.tripSeat.busSeat.id,
      seatNumber: bookingSeat.tripSeat.busSeat.seatNumber,
      seatType: bookingSeat.tripSeat.busSeat.seatType,
      deck: bookingSeat.tripSeat.busSeat.deck,
      rowNumber: bookingSeat.tripSeat.busSeat.rowNumber,
      columnNumber: bookingSeat.tripSeat.busSeat.columnNumber,
      physicalSeatActive: bookingSeat.tripSeat.busSeat.isActive,
    }));

  return {
    id: booking.id,
    bookingReference: booking.bookingReference,
    tripId: booking.tripId,
    passengerId: booking.passengerId,
    status: booking.status,
    totalAmount: formatMoney(booking.totalAmount),
    currency: booking.currency,
    expiresAt: booking.expiresAt,
    confirmedAt: booking.confirmedAt,
    cancelledAt: booking.cancelledAt,
    createdAt: booking.createdAt,
    updatedAt: booking.updatedAt,
    trip: booking.trip,
    seats,
  };
}

function generateBookingReference() {
  const value = randomBytes(8).toString("hex").toUpperCase();
  const groups = value.match(/.{4}/g).join("-");

  return `BB-${groups}`;
}

// When a passenger viewer is supplied, hide other passengers' bookings by
// returning the same 404 as a missing record.
function assertBookingOwnership(booking, passengerId) {
  if (passengerId === undefined || passengerId === null) {
    return;
  }

  if (booking.passengerId !== passengerId) {
    throw createServiceError("Booking not found", 404);
  }
}

function normalizeSeatIds(seatIds) {
  if (!Array.isArray(seatIds) || seatIds.length === 0) {
    throw createServiceError(
      "seatIds must be a non-empty array",
      400
    );
  }

  if (seatIds.length > MAX_SEATS_PER_BOOKING) {
    throw createServiceError(
      `A booking can contain at most ${MAX_SEATS_PER_BOOKING} seats`,
      400
    );
  }

  const normalized = [];
  const seen = new Set();

  for (const value of seatIds) {
    let id;

    if (typeof value === "number") {
      id = value;
    } else if (
      typeof value === "string" &&
      /^\d+$/.test(value.trim())
    ) {
      id = Number(value.trim());
    } else {
      throw createServiceError("Invalid seat ID", 400);
    }

    if (!Number.isSafeInteger(id) || id <= 0) {
      throw createServiceError("Invalid seat ID", 400);
    }

    if (seen.has(id)) {
      throw createServiceError(
        "Duplicate seat IDs are not allowed",
        400
      );
    }

    seen.add(id);
    normalized.push(id);
  }

  // Consistent lock ordering reduces deadlock risk for multi-seat requests.
  return normalized.sort((a, b) => a - b);
}

function validateBookingReference(value) {
  if (typeof value !== "string" || !value.trim()) {
    throw createServiceError("Invalid booking reference", 400);
  }

  const reference = value.trim().toUpperCase();

  if (reference.length > 64) {
    throw createServiceError("Invalid booking reference", 400);
  }

  return reference;
}

async function lockTrip(tx, tripId) {
  const locked = await tx.$queryRaw`
    SELECT "id"
    FROM "Trip"
    WHERE "id" = ${tripId}
    FOR UPDATE
  `;

  if (locked.length === 0) {
    throw createServiceError("Trip not found", 404);
  }

  const trip = await tx.trip.findUnique({
    where: { id: tripId },
    select: tripSelect,
  });

  if (!trip) {
    throw createServiceError("Trip not found", 404);
  }

  return trip;
}

async function lockTripSeats(tx, tripId, seatIds) {
  if (seatIds.length === 0) {
    return;
  }

  await tx.$queryRaw`
    SELECT "id"
    FROM "TripSeat"
    WHERE "tripId" = ${tripId}
      AND "id" IN (${Prisma.join(seatIds)})
    ORDER BY "id" ASC
    FOR UPDATE
  `;
}

async function lockPhysicalSeats(tx, busSeatIds) {
  if (busSeatIds.length === 0) {
    return;
  }

  await tx.$queryRaw`
    SELECT "id"
    FROM "BusSeat"
    WHERE "id" IN (${Prisma.join(busSeatIds)})
    ORDER BY "id" ASC
    FOR UPDATE
  `;
}

async function lockBookingRow(tx, bookingId) {
  const locked = await tx.$queryRaw`
    SELECT "id"
    FROM "Booking"
    WHERE "id" = ${bookingId}
    FOR UPDATE
  `;

  if (locked.length === 0) {
    throw createServiceError("Booking not found", 404);
  }
}

function assertTripEligible(trip, now) {
  if (!BOOKABLE_TRIP_STATUSES.has(trip.status)) {
    throw createServiceError(
      "Trip is not open for booking",
      409
    );
  }

  if (trip.departureTime.getTime() <= now.getTime()) {
    throw createServiceError(
      "Trip has already departed",
      409
    );
  }
}

async function getBookingRecord(tx, bookingId) {
  const booking = await tx.booking.findUnique({
    where: { id: bookingId },
    include: bookingInclude,
  });

  if (!booking) {
    throw createServiceError("Booking not found", 404);
  }

  return booking;
}

async function getActiveAssignments(tx, bookingId) {
  return tx.bookingSeat.findMany({
    where: {
      bookingId,
      isActive: true,
    },
    select: {
      id: true,
      tripSeatId: true,
      tripSeat: {
        select: {
          id: true,
          tripId: true,
          status: true,
        },
      },
    },
    orderBy: {
      tripSeatId: "asc",
    },
  });
}

async function releaseBookingSeats(
  tx,
  bookingId,
  tripId,
  expectedStatus,
  nextStatus,
  { allowEmpty = false } = {}
) {
  const assignments = await getActiveAssignments(tx, bookingId);

  if (assignments.length === 0) {
    if (allowEmpty) {
      return [];
    }

    throw createServiceError("Booking has no active seats", 409);
  }

  if (
    assignments.some(
      (assignment) => assignment.tripSeat.tripId !== tripId
    )
  ) {
    throw createServiceError(
      "Booking seats do not belong to this trip",
      409
    );
  }

  if (
    assignments.some(
      (assignment) =>
        assignment.tripSeat.status !== expectedStatus
    )
  ) {
    throw createServiceError(
      "Seats are no longer in the expected state for this booking",
      409
    );
  }

  const seatIds = assignments.map(
    (assignment) => assignment.tripSeatId
  );

  await lockTripSeats(tx, tripId, seatIds);

  const updated = await tx.tripSeat.updateMany({
    where: {
      tripId,
      id: { in: seatIds },
      status: expectedStatus,
    },
    data: {
      status: nextStatus,
    },
  });

  if (updated.count !== seatIds.length) {
    throw createServiceError(
      "Seats are no longer in the expected state for this booking",
      409
    );
  }

  await tx.bookingSeat.updateMany({
    where: {
      id: {
        in: assignments.map((assignment) => assignment.id),
      },
    },
    data: {
      isActive: false,
    },
  });

  return seatIds;
}

async function reclaimExpiredTripBookings(tx, tripId, now) {
  const candidates = await tx.booking.findMany({
    where: {
      tripId,
      status: "PENDING",
      expiresAt: { lte: now },
    },
    select: {
      id: true,
    },
    orderBy: {
      id: "asc",
    },
  });

  const seatEvents = [];

  for (const candidate of candidates) {
    await lockBookingRow(tx, candidate.id);

    const booking = await tx.booking.findUnique({
      where: { id: candidate.id },
      select: {
        status: true,
        expiresAt: true,
      },
    });

    if (!booking || !isPendingExpired(booking, now)) {
      continue;
    }

    const releasedSeatIds = await releaseBookingSeats(
      tx,
      candidate.id,
      tripId,
      "LOCKED",
      "AVAILABLE",
      { allowEmpty: true }
    );

    await tx.booking.update({
      where: { id: candidate.id },
      data: { status: "EXPIRED" },
    });

    await recordBookingStatusAudit(tx, {
      bookingId: candidate.id,
      previousStatus: "PENDING",
      newStatus: "EXPIRED",
      actor: "system:expiration",
      reason: "Booking lock expired",
    });

    seatEvents.push(
      ...(await buildSeatAvailabilityEvents(
        tx,
        tripId,
        releasedSeatIds,
        "AVAILABLE",
        now.toISOString()
      ))
    );
  }

  return seatEvents;
}

export async function createBooking(tripId, seatIds, passengerId) {
  if (!Number.isSafeInteger(passengerId) || passengerId <= 0) {
    throw createServiceError(
      "Passenger authentication is required",
      401
    );
  }

  const normalizedSeatIds = normalizeSeatIds(seatIds);

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const result = await runTransaction(async (tx) => {
        const config = getBookingConfig();
        const trip = await lockTrip(tx, tripId);
        const now = new Date();

        assertTripEligible(trip, now);

        // Reclaim expired locks for this trip before checking availability.
        const reclaimEvents = await reclaimExpiredTripBookings(
          tx,
          tripId,
          now
        );

        await lockTripSeats(tx, tripId, normalizedSeatIds);

        const seatRows = await tx.tripSeat.findMany({
          where: {
            tripId,
            id: { in: normalizedSeatIds },
          },
          select: {
            id: true,
            busSeatId: true,
          },
        });

        if (seatRows.length !== normalizedSeatIds.length) {
          throw createServiceError(
            "Seat not found for this trip",
            404
          );
        }

        // Serialize against physical seat activation changes while the
        // booking checks the current isActive flag.
        await lockPhysicalSeats(
          tx,
          seatRows
            .map((seat) => seat.busSeatId)
            .sort((a, b) => a - b)
        );

        const seats = await tx.tripSeat.findMany({
          where: {
            tripId,
            id: { in: normalizedSeatIds },
          },
          include: {
            busSeat: {
              select: busSeatSelect,
            },
          },
        });

        if (seats.length !== normalizedSeatIds.length) {
          throw createServiceError(
            "Seat not found for this trip",
            404
          );
        }

        const seatsById = new Map(
          seats.map((seat) => [seat.id, seat])
        );
        const requestedSeats = normalizedSeatIds.map((id) =>
          seatsById.get(id)
        );

        const inactiveSeat = requestedSeats.find(
          (seat) => !seat.busSeat.isActive
        );

        if (inactiveSeat) {
          throw createServiceError(
            `Seat ${inactiveSeat.busSeat.seatNumber} is not active`,
            409
          );
        }

        const unavailableSeat = requestedSeats.find(
          (seat) => seat.status !== "AVAILABLE"
        );

        if (unavailableSeat) {
          throw createServiceError(
            `Seat ${unavailableSeat.busSeat.seatNumber} is not available`,
            409
          );
        }

        const totalAmount = config.seatPrice.mul(
          requestedSeats.length
        );

        const booking = await tx.booking.create({
          data: {
            bookingReference: generateBookingReference(),
            tripId,
            passengerId,
            status: "PENDING",
            totalAmount,
            currency: config.currency,
            expiresAt: new Date(
              Date.now() + config.lockDurationMs
            ),
          },
          select: {
            id: true,
          },
        });

        await tx.bookingSeat.createMany({
          data: requestedSeats.map((seat) => ({
            bookingId: booking.id,
            tripSeatId: seat.id,
            seatPrice: config.seatPrice,
          })),
        });

        const locked = await tx.tripSeat.updateMany({
          where: {
            tripId,
            id: { in: normalizedSeatIds },
            status: "AVAILABLE",
          },
          data: {
            status: "LOCKED",
          },
        });

        if (locked.count !== requestedSeats.length) {
          throw createServiceError(
            "One or more seats are no longer available",
            409
          );
        }

        await recordBookingStatusAudit(tx, {
          bookingId: booking.id,
          previousStatus: null,
          newStatus: "PENDING",
          actor: `passenger:${passengerId}`,
          reason: "Booking created and seats locked",
        });

        const seatEvents = [
          ...reclaimEvents,
          ...(await buildSeatAvailabilityEvents(
            tx,
            tripId,
            normalizedSeatIds,
            "LOCKED",
            now.toISOString()
          )),
        ];

        return {
          booking: mapBooking(
            await getBookingRecord(tx, booking.id)
          ),
          seatEvents,
        };
      });

      emitSeatAvailabilityUpdates(result.seatEvents);

      return result.booking;
    } catch (error) {
      if (attempt < 2 && isBookingReferenceConflict(error)) {
        continue;
      }

      if (error?.code === "P2002") {
        throw createServiceError(
          "Seat is no longer available",
          409
        );
      }

      throw error;
    }
  }

  throw createServiceError(
    "Unable to generate a unique booking reference",
    500
  );
}

export async function getBookingById(
  bookingId,
  { passengerId } = {}
) {
  let booking = await prisma.booking.findUnique({
    where: { id: bookingId },
    include: bookingInclude,
  });

  if (!booking) {
    throw createServiceError("Booking not found", 404);
  }

  assertBookingOwnership(booking, passengerId);

  const expiredEvents = await expireBookingIfNeeded(bookingId);

  if (expiredEvents.length > 0) {
    booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      include: bookingInclude,
    });

    assertBookingOwnership(booking, passengerId);
  }

  return mapBooking(booking);
}

export async function getBookingByReference(
  reference,
  { passengerId } = {}
) {
  const bookingReference = validateBookingReference(reference);

  let booking = await prisma.booking.findUnique({
    where: { bookingReference },
    include: bookingInclude,
  });

  if (!booking) {
    throw createServiceError("Booking not found", 404);
  }

  assertBookingOwnership(booking, passengerId);

  const expiredEvents = await expireBookingIfNeeded(booking.id);

  if (expiredEvents.length > 0) {
    booking = await prisma.booking.findUnique({
      where: { bookingReference },
      include: bookingInclude,
    });

    assertBookingOwnership(booking, passengerId);
  }

  return mapBooking(booking);
}

// Administrative read path. There is no operator identity model yet, so the
// shared administrative key is the authorization boundary. The read still
// applies lazy expiry and returns the append-only audit trail.
export async function getBookingForAdmin(bookingId) {
  await expireBookingIfNeeded(bookingId);

  const booking = await prisma.booking.findUnique({
    where: { id: bookingId },
    include: bookingAdminInclude,
  });

  if (!booking) {
    throw createServiceError("Booking not found", 404);
  }

  return {
    ...mapBooking(booking),
    statusAudits: (booking.statusAudits ?? []).map((audit) => ({
      id: audit.id,
      previousStatus: audit.previousStatus,
      newStatus: audit.newStatus,
      actor: audit.actor,
      reason: audit.reason,
      createdAt: audit.createdAt,
    })),
  };
}

const BOOKING_STATUS_VALUES = new Set([
  "PENDING",
  "CONFIRMED",
  "EXPIRED",
  "CANCELLED",
]);

export async function listPassengerBookings(
  passengerId,
  { page = 1, limit = 10, status, journeyDate } = {}
) {
  if (!Number.isSafeInteger(passengerId) || passengerId <= 0) {
    throw createServiceError(
      "Passenger authentication is required",
      401
    );
  }

  const normalizedStatus =
    typeof status === "string" && status.trim()
      ? status.trim().toUpperCase()
      : undefined;

  if (
    normalizedStatus !== undefined &&
    !BOOKING_STATUS_VALUES.has(normalizedStatus)
  ) {
    throw createServiceError("Invalid booking status", 400);
  }

  const journeyDateRange = parseJourneyDateRange(journeyDate);

  // History reads must not show a stale LOCKED/PENDING booking after its
  // lock has expired.
  await expirePendingBookings({
    passengerId,
    limit: 100,
  });

  const where = {
    passengerId,
    ...(normalizedStatus ? { status: normalizedStatus } : {}),
    ...(journeyDateRange
      ? {
          trip: {
            journeyDate: journeyDateRange,
          },
        }
      : {}),
  };

  // Newest first with a stable secondary key so pagination cannot repeat or
  // skip rows when several bookings share a creation timestamp.
  const [bookings, total] = await Promise.all([
    prisma.booking.findMany({
      where,
      include: bookingInclude,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.booking.count({ where }),
  ]);

  return {
    bookings: bookings.map(mapBooking),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
  };
}

export async function confirmBooking(
  bookingId,
  { passengerId, actor, reason } = {}
) {
  const resolvedActor =
    actor ?? (passengerId ? `passenger:${passengerId}` : "system:trusted");

  const preliminary = await prisma.booking.findUnique({
    where: { id: bookingId },
    select: { tripId: true },
  });

  if (!preliminary) {
    throw createServiceError("Booking not found", 404);
  }

  const result = await runTransaction(async (tx) => {
    const now = new Date();
    const trip = await lockTrip(tx, preliminary.tripId);

    await lockBookingRow(tx, bookingId);

    const booking = await getBookingRecord(tx, bookingId);

    assertBookingOwnership(booking, passengerId);

    if (booking.status === "CONFIRMED") {
      throw createServiceError(
        "Booking is already confirmed",
        409
      );
    }

    if (booking.status === "CANCELLED") {
      throw createServiceError("Booking is cancelled", 409);
    }

    if (booking.status === "EXPIRED") {
      throw createServiceError("Booking has expired", 409);
    }

    if (booking.status !== "PENDING") {
      throw createServiceError(
        "Booking cannot be confirmed",
        409
      );
    }

    if (
      booking.expiresAt &&
      booking.expiresAt.getTime() <= now.getTime()
    ) {
      const releasedSeatIds = await releaseBookingSeats(
        tx,
        bookingId,
        trip.id,
        "LOCKED",
        "AVAILABLE",
        { allowEmpty: true }
      );

      await tx.booking.update({
        where: { id: bookingId },
        data: { status: "EXPIRED" },
      });

      await recordBookingStatusAudit(tx, {
        bookingId,
        previousStatus: "PENDING",
        newStatus: "EXPIRED",
        actor: "system:expiration",
        reason: "Booking lock expired before confirmation",
      });

      return {
        outcome: "EXPIRED",
        seatEvents: await buildSeatAvailabilityEvents(
          tx,
          trip.id,
          releasedSeatIds,
          "AVAILABLE",
          now.toISOString()
        ),
      };
    }

    if (!BOOKABLE_TRIP_STATUSES.has(trip.status)) {
      throw createServiceError(
        "Trip is no longer open for booking",
        409
      );
    }

    const assignments = await getActiveAssignments(
      tx,
      bookingId
    );

    if (assignments.length === 0) {
      throw createServiceError(
        "Booking has no active seats",
        409
      );
    }

    if (
      assignments.some(
        (assignment) =>
          assignment.tripSeat.tripId !== trip.id
      )
    ) {
      throw createServiceError(
        "Booking seats do not belong to this trip",
        409
      );
    }

    if (
      assignments.some(
        (assignment) =>
          assignment.tripSeat.status !== "LOCKED"
      )
    ) {
      throw createServiceError(
        "Seats are no longer locked by this booking",
        409
      );
    }

    const seatIds = assignments.map(
      (assignment) => assignment.tripSeatId
    );

    await lockTripSeats(tx, trip.id, seatIds);

    const booked = await tx.tripSeat.updateMany({
      where: {
        tripId: trip.id,
        id: { in: seatIds },
        status: "LOCKED",
      },
      data: {
        status: "BOOKED",
      },
    });

    if (booked.count !== seatIds.length) {
      throw createServiceError(
        "Seats are no longer locked by this booking",
        409
      );
    }

    await tx.booking.update({
      where: { id: bookingId },
      data: {
        status: "CONFIRMED",
        confirmedAt: now,
        expiresAt: null,
      },
    });

    await recordBookingStatusAudit(tx, {
      bookingId,
      previousStatus: "PENDING",
      newStatus: "CONFIRMED",
      actor: resolvedActor,
      reason: reason ?? "Booking confirmed",
    });

    return {
      outcome: "CONFIRMED",
      booking: mapBooking(
        await getBookingRecord(tx, bookingId)
      ),
      seatEvents: await buildSeatAvailabilityEvents(
        tx,
        trip.id,
        seatIds,
        "BOOKED",
        now.toISOString()
      ),
    };
  });

  emitSeatAvailabilityUpdates(result.seatEvents ?? []);

  if (result.outcome === "EXPIRED") {
    throw createServiceError("Booking has expired", 409);
  }

  return result.booking;
}

export async function cancelBooking(
  bookingId,
  { passengerId } = {}
) {
  const preliminary = await prisma.booking.findUnique({
    where: { id: bookingId },
    select: { tripId: true },
  });

  if (!preliminary) {
    throw createServiceError("Booking not found", 404);
  }

  const result = await runTransaction(async (tx) => {
    const now = new Date();
    const trip = await lockTrip(tx, preliminary.tripId);

    await lockBookingRow(tx, bookingId);

    const booking = await getBookingRecord(tx, bookingId);

    assertBookingOwnership(booking, passengerId);

    if (booking.status === "CANCELLED") {
      const existingRefund = await findBookingRefund(tx, bookingId);

      return {
        outcome: "CANCELLED",
        booking: mapBooking(booking),
        refundId: existingRefund?.id ?? null,
      };
    }

    if (booking.status === "EXPIRED") {
      throw createServiceError("Booking has expired", 409);
    }

    if (booking.status === "PENDING") {
      if (
        booking.expiresAt &&
        booking.expiresAt.getTime() <= now.getTime()
      ) {
        const releasedSeatIds = await releaseBookingSeats(
          tx,
          bookingId,
          trip.id,
          "LOCKED",
          "AVAILABLE",
          { allowEmpty: true }
        );

        await tx.booking.update({
          where: { id: bookingId },
          data: { status: "EXPIRED" },
        });

        await recordBookingStatusAudit(tx, {
          bookingId,
          previousStatus: "PENDING",
          newStatus: "EXPIRED",
          actor: "system:expiration",
          reason: "Booking lock expired before cancellation",
        });

        return {
          outcome: "EXPIRED",
          seatEvents: await buildSeatAvailabilityEvents(
            tx,
            trip.id,
            releasedSeatIds,
            "AVAILABLE",
            now.toISOString()
          ),
        };
      }

      const releasedSeatIds = await releaseBookingSeats(
        tx,
        bookingId,
        trip.id,
        "LOCKED",
        "AVAILABLE",
        { allowEmpty: true }
      );

      const cancelled = await tx.booking.update({
        where: { id: bookingId },
        data: {
          status: "CANCELLED",
          cancelledAt: now,
          expiresAt: null,
        },
        include: bookingInclude,
      });

      await recordBookingStatusAudit(tx, {
        bookingId,
        previousStatus: "PENDING",
        newStatus: "CANCELLED",
        actor: `passenger:${passengerId}`,
        reason: "Pending booking cancelled",
      });

      return {
        outcome: "CANCELLED",
        booking: mapBooking(cancelled),
        refundId: null,
        seatEvents: await buildSeatAvailabilityEvents(
          tx,
          trip.id,
          releasedSeatIds,
          "AVAILABLE",
          now.toISOString()
        ),
      };
    }

    if (booking.status === "CONFIRMED") {
      const config = getBookingConfig();
      const cancellationDeadline = new Date(
        trip.departureTime.getTime() -
          config.cancellationCutoffMs
      );

      if (now.getTime() > cancellationDeadline.getTime()) {
        throw createServiceError(
          "Cancellation window has closed",
          409
        );
      }

      const releasedSeatIds = await releaseBookingSeats(
        tx,
        bookingId,
        trip.id,
        "BOOKED",
        "AVAILABLE",
        { allowEmpty: true }
      );

      const cancelled = await tx.booking.update({
        where: { id: bookingId },
        data: {
          status: "CANCELLED",
          cancelledAt: now,
          expiresAt: null,
        },
        include: bookingInclude,
      });

      const refund = await createRefundForBooking(tx, bookingId, {
        reason: "Confirmed booking cancelled by passenger",
      });

      await recordBookingStatusAudit(tx, {
        bookingId,
        previousStatus: "CONFIRMED",
        newStatus: "CANCELLED",
        actor: `passenger:${passengerId}`,
        reason: "Confirmed booking cancelled",
      });

      return {
        outcome: "CANCELLED",
        booking: mapBooking(cancelled),
        refundId: refund?.id ?? null,
        seatEvents: await buildSeatAvailabilityEvents(
          tx,
          trip.id,
          releasedSeatIds,
          "AVAILABLE",
          now.toISOString()
        ),
      };
    }

    throw createServiceError(
      "Booking cannot be cancelled",
      409
    );
  });

  emitSeatAvailabilityUpdates(result.seatEvents ?? []);

  if (result.outcome === "EXPIRED") {
    throw createServiceError("Booking has expired", 409);
  }

  // The refund network call must never run inside the cancellation
  // transaction. A provider failure leaves the cancellation and seat release
  // committed while the refund record records the reconciliation requirement.
  if (result.refundId) {
    try {
      await requestRefund(result.refundId);
    } catch (error) {
      console.error(
        `Refund request failed for refund ${result.refundId}:`,
        error?.name ?? "UnknownError"
      );
    }
  }

  const refundRecord = result.refundId
    ? await prisma.refund.findUnique({
        where: { id: result.refundId },
      })
    : await findBookingRefund(prisma, bookingId);

  return {
    ...result.booking,
    refund: mapRefund(refundRecord ?? null),
  };
}

// Explicit expiration service. It is used lazily by write and read paths and
// remains available to a future scheduler or maintenance job. It is never
// exposed through an unauthenticated HTTP endpoint.
export async function expirePendingBookings({
  now = new Date(),
  limit = 100,
  passengerId,
  tripId,
} = {}) {
  if (
    !(now instanceof Date) ||
    Number.isNaN(now.getTime())
  ) {
    throw createServiceError("Invalid expiration time", 400);
  }

  if (
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 1000
  ) {
    throw createServiceError(
      "Expiration limit must be an integer between 1 and 1000",
      400
    );
  }

  if (
    passengerId !== undefined &&
    (!Number.isSafeInteger(passengerId) || passengerId <= 0)
  ) {
    throw createServiceError("Invalid passenger ID", 400);
  }

  if (
    tripId !== undefined &&
    (!Number.isSafeInteger(tripId) || tripId <= 0)
  ) {
    throw createServiceError("Invalid trip ID", 400);
  }

  const candidates = await prisma.booking.findMany({
    where: {
      status: "PENDING",
      expiresAt: { lte: now },
      ...(passengerId !== undefined ? { passengerId } : {}),
      ...(tripId !== undefined ? { tripId } : {}),
    },
    select: {
      id: true,
      tripId: true,
    },
    orderBy: [{ expiresAt: "asc" }, { id: "asc" }],
    take: limit,
  });

  const summary = {
    checked: candidates.length,
    expired: 0,
    skipped: 0,
    failed: 0,
  };

  for (const candidate of candidates) {
    try {
      const outcome = await runTransaction(async (tx) => {
        await lockTrip(tx, candidate.tripId);
        await lockBookingRow(tx, candidate.id);

        const booking = await tx.booking.findUnique({
          where: { id: candidate.id },
          select: {
            status: true,
            expiresAt: true,
          },
        });

        if (!booking || !isPendingExpired(booking, now)) {
          return { status: "skipped" };
        }

        const releasedSeatIds = await releaseBookingSeats(
          tx,
          candidate.id,
          candidate.tripId,
          "LOCKED",
          "AVAILABLE",
          { allowEmpty: true }
        );

        await tx.booking.update({
          where: { id: candidate.id },
          data: { status: "EXPIRED" },
        });

        await recordBookingStatusAudit(tx, {
          bookingId: candidate.id,
          previousStatus: "PENDING",
          newStatus: "EXPIRED",
          actor: "system:expiration",
          reason: "Booking lock expired",
        });

        return {
          status: "expired",
          seatEvents: await buildSeatAvailabilityEvents(
            tx,
            candidate.tripId,
            releasedSeatIds,
            "AVAILABLE",
            now.toISOString()
          ),
        };
      });

      emitSeatAvailabilityUpdates(outcome.seatEvents ?? []);

      if (outcome.status === "expired") {
        summary.expired += 1;
      } else {
        summary.skipped += 1;
      }
    } catch {
      summary.failed += 1;
      console.error(
        `Booking expiration failed for booking ${candidate.id}`
      );
    }
  }

  return summary;
}
