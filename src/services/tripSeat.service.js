import { prisma } from "../config/database.js";
import {
  MAX_DECK,
  MIN_DECK,
  isSeatManageableTripStatus,
  isValidManualSeatStatus,
  isValidSeatStatus,
  isValidSeatType,
} from "../utils/seatConstants.js";
import { expirePendingBookings } from "./booking.service.js";

const INITIALIZED_STATE = "INITIALIZED";
const NOT_INITIALIZED_STATE = "INVENTORY_NOT_INITIALIZED";
const READ_EXPIRY_LIMIT = 200;

function createServiceError(message, statusCode = 400, appCode) {
  const error = new Error(message);
  error.statusCode = statusCode;

  if (appCode) {
    error.appCode = appCode;
  }

  return error;
}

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
};

const tripInitSelect = {
  ...tripSelect,
  bus: {
    select: {
      id: true,
      busNumber: true,
      activeSeatLayoutVersion: true,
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
  layoutVersion: true,
};

function validateFilters({ seatType, status, deck }) {
  if (seatType !== undefined && !isValidSeatType(seatType)) {
    throw createServiceError("Invalid seat type", 400);
  }

  if (status !== undefined && !isValidSeatStatus(status)) {
    throw createServiceError("Invalid seat status", 400);
  }

  if (
    deck !== undefined &&
    (!Number.isInteger(deck) || deck < MIN_DECK || deck > MAX_DECK)
  ) {
    throw createServiceError(
      `deck must be between ${MIN_DECK} and ${MAX_DECK}`,
      400
    );
  }
}

function createStatusSummary(
  statusCounts,
  { bookableSeats = 0, inactiveSeats = 0 } = {}
) {
  const summary = {
    totalSeats: 0,
    availableSeats: 0,
    lockedSeats: 0,
    bookedSeats: 0,
    blockedSeats: 0,
    bookableSeats,
    inactiveSeats,
    unavailableSeats: 0,
    availabilityPercentage: 0,
  };

  for (const entry of statusCounts) {
    summary[`${entry.status.toLowerCase()}Seats`] = entry.count;
    summary.totalSeats += entry.count;
  }

  summary.unavailableSeats = Math.max(
    0,
    summary.totalSeats - bookableSeats
  );

  summary.availabilityPercentage =
    summary.totalSeats === 0
      ? 0
      : Math.round((bookableSeats / summary.totalSeats) * 10000) /
        100;

  return summary;
}

function computeSeatCounts(tripSeats) {
  const counts = new Map();
  let bookableSeats = 0;
  let inactiveSeats = 0;

  for (const tripSeat of tripSeats) {
    counts.set(
      tripSeat.status,
      (counts.get(tripSeat.status) ?? 0) + 1
    );

    if (!tripSeat.busSeat.isActive) {
      inactiveSeats += 1;
    } else if (tripSeat.status === "AVAILABLE") {
      bookableSeats += 1;
    }
  }

  return {
    statusCounts: [...counts.entries()].map(([status, count]) => ({
      status,
      count,
    })),
    bookableSeats,
    inactiveSeats,
  };
}

function mapTripSeat(tripSeat) {
  const isActive = tripSeat.busSeat.isActive;

  return {
    id: tripSeat.id,
    tripId: tripSeat.tripId,
    status: tripSeat.status,
    seatId: tripSeat.busSeat.id,
    seatNumber: tripSeat.busSeat.seatNumber,
    seatType: tripSeat.busSeat.seatType,
    deck: tripSeat.busSeat.deck,
    rowNumber: tripSeat.busSeat.rowNumber,
    columnNumber: tripSeat.busSeat.columnNumber,
    isActive,
    layoutVersion: tripSeat.busSeat.layoutVersion,
    bookable: isActive && tripSeat.status === "AVAILABLE",
  };
}

function assertTripReadable(trip) {
  if (!trip) {
    throw createServiceError("Trip not found", 404);
  }

  if (trip.status === "CANCELLED") {
    throw createServiceError(
      "Trip is cancelled",
      409,
      "TRIP_CANCELLED"
    );
  }
}

function assertTripManageable(trip) {
  assertTripReadable(trip);

  if (!isSeatManageableTripStatus(trip.status)) {
    throw createServiceError(
      "Trip is not eligible for seat inventory management",
      409,
      "TRIP_NOT_ELIGIBLE"
    );
  }
}

function sanitizeTripWithBusVersion(trip) {
  return {
    id: trip.id,
    busId: trip.busId,
    routeId: trip.routeId,
    journeyDate: trip.journeyDate,
    departureTime: trip.departureTime,
    arrivalTime: trip.arrivalTime,
    status: trip.status,
    bus: {
      id: trip.bus.id,
      busNumber: trip.bus.busNumber,
    },
  };
}

async function fetchTripSeats(client, tripId) {
  return client.tripSeat.findMany({
    where: { tripId },
    include: {
      busSeat: {
        select: busSeatSelect,
      },
    },
    orderBy: [
      { busSeat: { deck: "asc" } },
      { busSeat: { rowNumber: "asc" } },
      { busSeat: { columnNumber: "asc" } },
      { id: "asc" },
    ],
  });
}

export async function initializeTripSeats(tripId) {
  try {
    return await prisma.$transaction(
      async (tx) => {
        // Serialize initialization for the same trip.
        const lockedTrip = await tx.$queryRaw`
          SELECT "id"
          FROM "Trip"
          WHERE "id" = ${tripId}
          FOR UPDATE
        `;

        if (lockedTrip.length === 0) {
          throw createServiceError("Trip not found", 404);
        }

        const trip = await tx.trip.findUnique({
          where: { id: tripId },
          select: tripInitSelect,
        });

        assertTripManageable(trip);

        const existingCount = await tx.tripSeat.count({
          where: { tripId },
        });

        if (existingCount > 0) {
          throw createServiceError(
            `Trip seat inventory is already initialized with ${existingCount} seats`,
            409,
            "INVENTORY_ALREADY_INITIALIZED"
          );
        }

        const layoutVersion = trip.bus.activeSeatLayoutVersion;

        const activeSeats = await tx.busSeat.findMany({
          where: {
            busId: trip.busId,
            layoutVersion,
            isActive: true,
          },
          select: { id: true },
          orderBy: { id: "asc" },
        });

        if (activeSeats.length === 0) {
          throw createServiceError(
            "Bus has no active seats to initialize",
            400,
            "NO_ACTIVE_SEATS"
          );
        }

        await tx.tripSeat.createMany({
          data: activeSeats.map((seat) => ({
            tripId,
            busSeatId: seat.id,
            status: "AVAILABLE",
          })),
        });

        return {
          trip: sanitizeTripWithBusVersion(trip),
          layoutVersion,
          summary: createStatusSummary(
            [{ status: "AVAILABLE", count: activeSeats.length }],
            { bookableSeats: activeSeats.length, inactiveSeats: 0 }
          ),
        };
      },
      {
        maxWait: 5000,
        timeout: 10000,
      }
    );
  } catch (error) {
    // The unique constraint is the final guard if two transactions race.
    if (error?.code === "P2002") {
      throw createServiceError(
        "Trip seat inventory is already initialized",
        409,
        "INVENTORY_ALREADY_INITIALIZED"
      );
    }

    throw error;
  }
}

export async function getTripSeats(tripId, filters = {}) {
  validateFilters(filters);

  const trip = await prisma.trip.findUnique({
    where: { id: tripId },
    select: tripSelect,
  });

  assertTripReadable(trip);

  // Read-path expiry keeps availability accurate without a background
  // scheduler or a Redis dependency.
  await expirePendingBookings({
    tripId,
    limit: READ_EXPIRY_LIMIT,
  });

  const tripSeats = await fetchTripSeats(prisma, tripId);
  const counts = computeSeatCounts(tripSeats);
  const summary = createStatusSummary(counts.statusCounts, {
    bookableSeats: counts.bookableSeats,
    inactiveSeats: counts.inactiveSeats,
  });

  const filteredSeats = tripSeats.filter((tripSeat) => {
    if (
      filters.seatType !== undefined &&
      tripSeat.busSeat.seatType !== filters.seatType
    ) {
      return false;
    }

    if (
      filters.status !== undefined &&
      tripSeat.status !== filters.status
    ) {
      return false;
    }

    if (
      filters.deck !== undefined &&
      tripSeat.busSeat.deck !== filters.deck
    ) {
      return false;
    }

    return true;
  });

  return {
    trip,
    initialized: summary.totalSeats > 0,
    inventoryState:
      summary.totalSeats > 0
        ? INITIALIZED_STATE
        : NOT_INITIALIZED_STATE,
    filters: {
      ...(filters.seatType !== undefined && {
        seatType: filters.seatType,
      }),
      ...(filters.status !== undefined && {
        status: filters.status,
      }),
      ...(filters.deck !== undefined && { deck: filters.deck }),
    },
    summary,
    totalReturned: filteredSeats.length,
    seats: filteredSeats.map(mapTripSeat),
  };
}

export async function getTripSeatAvailability(tripId) {
  const trip = await prisma.trip.findUnique({
    where: { id: tripId },
    select: {
      id: true,
      status: true,
    },
  });

  assertTripReadable(trip);

  await expirePendingBookings({
    tripId,
    limit: READ_EXPIRY_LIMIT,
  });

  const tripSeats = await prisma.tripSeat.findMany({
    where: { tripId },
    select: {
      status: true,
      busSeat: {
        select: {
          isActive: true,
        },
      },
    },
  });

  const counts = computeSeatCounts(tripSeats);
  const summary = createStatusSummary(counts.statusCounts, {
    bookableSeats: counts.bookableSeats,
    inactiveSeats: counts.inactiveSeats,
  });

  return {
    tripId: trip.id,
    tripStatus: trip.status,
    initialized: summary.totalSeats > 0,
    inventoryState:
      summary.totalSeats > 0
        ? INITIALIZED_STATE
        : NOT_INITIALIZED_STATE,
    summary,
  };
}

export async function getTripSeatById(tripId, seatId) {
  const trip = await prisma.trip.findUnique({
    where: { id: tripId },
    select: {
      id: true,
      status: true,
    },
  });

  assertTripReadable(trip);

  await expirePendingBookings({
    tripId,
    limit: READ_EXPIRY_LIMIT,
  });

  const tripSeat = await prisma.tripSeat.findFirst({
    where: {
      id: seatId,
      tripId,
    },
    include: {
      busSeat: {
        select: busSeatSelect,
      },
      trip: {
        select: tripSelect,
      },
    },
  });

  if (!tripSeat) {
    throw createServiceError("Seat not found for this trip", 404);
  }

  return {
    ...mapTripSeat(tripSeat),
    seat: tripSeat.busSeat,
    trip: tripSeat.trip,
    createdAt: tripSeat.createdAt,
    updatedAt: tripSeat.updatedAt,
  };
}

// Administrative operation. Phase 4 deliberately limits manual changes to
// AVAILABLE <-> BLOCKED. BOOKED and LOCKED are owned by Phase 5 booking and
// seat-locking flows.
export async function updateTripSeatStatus(
  tripId,
  seatId,
  status,
  { actor } = {}
) {
  if (!isValidSeatStatus(status)) {
    throw createServiceError("Invalid seat status", 400);
  }

  if (!isValidManualSeatStatus(status)) {
    throw createServiceError(
      "Only AVAILABLE or BLOCKED status can be set manually",
      400
    );
  }

  return prisma.$transaction(
    async (tx) => {
      // Distinguish a missing trip from a seat that belongs to another trip.
      const trip = await tx.trip.findUnique({
        where: { id: tripId },
        select: { id: true, status: true },
      });

      assertTripManageable(trip);

      // Lock the inventory row so Phase 5 booking flows can serialize on it.
      const lockedSeat = await tx.$queryRaw`
        SELECT "id"
        FROM "TripSeat"
        WHERE "id" = ${seatId} AND "tripId" = ${tripId}
        FOR UPDATE
      `;

      if (lockedSeat.length === 0) {
        throw createServiceError(
          "Seat not found for this trip",
          404
        );
      }

      const tripSeat = await tx.tripSeat.findUnique({
        where: { id: seatId },
        include: {
          busSeat: {
            select: busSeatSelect,
          },
        },
      });

      if (!tripSeat) {
        throw createServiceError(
          "Seat not found for this trip",
          404
        );
      }

      if (tripSeat.status === "BOOKED") {
        throw createServiceError(
          "Booked seats cannot be modified manually",
          409
        );
      }

      if (tripSeat.status === "LOCKED") {
        throw createServiceError(
          "Locked seats cannot be modified manually",
          409
        );
      }

      if (!tripSeat.busSeat.isActive && status === "AVAILABLE") {
        throw createServiceError(
          "Inactive physical seats cannot be marked available",
          409
        );
      }

      if (tripSeat.status === status) {
        return mapTripSeat(tripSeat);
      }

      const updated = await tx.tripSeat.update({
        where: { id: seatId },
        data: { status },
        include: {
          busSeat: {
            select: busSeatSelect,
          },
        },
      });

      await tx.seatStatusAudit.create({
        data: {
          tripSeatId: seatId,
          previousStatus: tripSeat.status,
          newStatus: status,
          actor: actor ?? "ADMIN_API_KEY",
        },
      });

      return mapTripSeat(updated);
    },
    {
      maxWait: 5000,
      timeout: 10000,
    }
  );
}
