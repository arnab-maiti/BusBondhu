import { prisma } from "../config/database.js";
import {
  MAX_DECK,
  MIN_DECK,
  isValidSeatType,
} from "../utils/seatConstants.js";

const MAX_SEATS_PER_REQUEST = 500;

function createServiceError(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function normalizeSeatNumber(value) {
  if (typeof value !== "string") {
    throw createServiceError("seatNumber must be a string", 400);
  }

  const seatNumber = value.trim();

  if (!seatNumber) {
    throw createServiceError("seatNumber is required", 400);
  }

  if (seatNumber.length > 20) {
    throw createServiceError("seatNumber is too long", 400);
  }

  return seatNumber;
}

function parsePositiveCoordinate(value, fieldName) {
  if (!Number.isInteger(value) || value < 1) {
    throw createServiceError(
      `${fieldName} must be a positive integer`,
      400
    );
  }

  return value;
}

function parseDeck(value) {
  if (
    !Number.isInteger(value) ||
    value < MIN_DECK ||
    value > MAX_DECK
  ) {
    throw createServiceError(
      `deck must be between ${MIN_DECK} and ${MAX_DECK}`,
      400
    );
  }

  return value;
}

function parseSeatType(value) {
  if (!isValidSeatType(value)) {
    throw createServiceError("Invalid seat type", 400);
  }

  return value;
}

function parseIsActive(value) {
  if (typeof value !== "boolean") {
    throw createServiceError("isActive must be a boolean", 400);
  }

  return value;
}

export function parseLayoutVersion(value) {
  if (!Number.isInteger(value) || value < 1) {
    throw createServiceError(
      "layoutVersion must be a positive integer",
      400
    );
  }

  return value;
}

function normalizeSeatInput(input, index) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw createServiceError(`seats[${index}] must be an object`, 400);
  }

  return {
    seatNumber: normalizeSeatNumber(input.seatNumber),
    rowNumber: parsePositiveCoordinate(input.rowNumber, "rowNumber"),
    columnNumber: parsePositiveCoordinate(
      input.columnNumber,
      "columnNumber"
    ),
    deck:
      input.deck === undefined ? MIN_DECK : parseDeck(input.deck),
    seatType:
      input.seatType === undefined
        ? "SEATER"
        : parseSeatType(input.seatType),
    isActive:
      input.isActive === undefined
        ? true
        : parseIsActive(input.isActive),
  };
}

function normalizeSeatBatch(seats) {
  if (!Array.isArray(seats) || seats.length === 0) {
    throw createServiceError(
      "seats must be a non-empty array of seat definitions",
      400
    );
  }

  if (seats.length > MAX_SEATS_PER_REQUEST) {
    throw createServiceError(
      `A maximum of ${MAX_SEATS_PER_REQUEST} seats can be created at once`,
      400
    );
  }

  const normalized = seats.map((seat, index) =>
    normalizeSeatInput(seat, index)
  );

  const seenNumbers = new Set();
  const seenPositions = new Set();

  for (const seat of normalized) {
    if (seenNumbers.has(seat.seatNumber)) {
      throw createServiceError(
        `Duplicate seat number in request: ${seat.seatNumber}`,
        400
      );
    }
    seenNumbers.add(seat.seatNumber);

    const position = `${seat.deck}:${seat.rowNumber}:${seat.columnNumber}`;

    if (seenPositions.has(position)) {
      throw createServiceError(
        `Duplicate seat position in request: deck ${seat.deck}, row ${seat.rowNumber}, column ${seat.columnNumber}`,
        400
      );
    }
    seenPositions.add(position);
  }

  return normalized;
}

function sortSeats(seats) {
  return [...seats].sort(
    (a, b) =>
      a.deck - b.deck ||
      a.rowNumber - b.rowNumber ||
      a.columnNumber - b.columnNumber ||
      a.seatNumber.localeCompare(b.seatNumber)
  );
}

async function lockBus(tx, busId) {
  // Lock the bus row so layout changes for the same bus serialize.
  const result = await tx.$queryRaw`
    SELECT "id", "busNumber", "activeSeatLayoutVersion"
    FROM "Bus"
    WHERE "id" = ${busId}
    FOR UPDATE
  `;

  if (result.length === 0) {
    throw createServiceError("Bus not found", 404);
  }

  return result[0];
}

async function assertNoSeatConflicts(
  tx,
  { busId, layoutVersion, normalized }
) {
  const seatNumbers = [
    ...new Set(normalized.map((seat) => seat.seatNumber)),
  ];

  const existing = await tx.busSeat.findMany({
    where: {
      busId,
      layoutVersion,
      OR: [
        { seatNumber: { in: seatNumbers } },
        ...normalized.map((seat) => ({
          deck: seat.deck,
          rowNumber: seat.rowNumber,
          columnNumber: seat.columnNumber,
        })),
      ],
    },
    select: {
      seatNumber: true,
      rowNumber: true,
      columnNumber: true,
      deck: true,
    },
  });

  if (existing.length === 0) {
    return;
  }

  const existingNumbers = new Set(
    existing.map((seat) => seat.seatNumber)
  );
  const numberConflict = normalized.find((seat) =>
    existingNumbers.has(seat.seatNumber)
  );

  if (numberConflict) {
    throw createServiceError(
      `Seat number "${numberConflict.seatNumber}" already exists in layout version ${layoutVersion}`,
      409
    );
  }

  const existingPositions = new Set(
    existing.map(
      (seat) =>
        `${seat.deck}:${seat.rowNumber}:${seat.columnNumber}`
    )
  );

  const positionConflict = normalized.find((seat) =>
    existingPositions.has(
      `${seat.deck}:${seat.rowNumber}:${seat.columnNumber}`
    )
  );

  throw createServiceError(
    `Seat position (deck ${positionConflict.deck}, row ${positionConflict.rowNumber}, column ${positionConflict.columnNumber}) already exists in layout version ${layoutVersion}`,
    409
  );
}

export async function createBusSeats(busId, seats) {
  const normalized = normalizeSeatBatch(seats);

  return prisma.$transaction(
    async (tx) => {
      const bus = await lockBus(tx, busId);
      const layoutVersion = bus.activeSeatLayoutVersion;

      await assertNoSeatConflicts(tx, {
        busId,
        layoutVersion,
        normalized,
      });

      const created = await tx.busSeat.createManyAndReturn({
        data: normalized.map((seat) => ({
          busId,
          layoutVersion,
          ...seat,
        })),
      });

      return {
        bus: {
          id: bus.id,
          busNumber: bus.busNumber,
        },
        layoutVersion,
        seats: sortSeats(created),
      };
    },
    {
      maxWait: 5000,
      timeout: 10000,
    }
  );
}

export async function createBusLayoutVersion(busId, seats) {
  const normalized = normalizeSeatBatch(seats);

  return prisma.$transaction(
    async (tx) => {
      const bus = await lockBus(tx, busId);

      const aggregate = await tx.busSeat.aggregate({
        where: { busId },
        _max: { layoutVersion: true },
      });

      const highestVersion = aggregate._max.layoutVersion ?? 0;
      const layoutVersion =
        Math.max(bus.activeSeatLayoutVersion, highestVersion) + 1;

      const created = await tx.busSeat.createManyAndReturn({
        data: normalized.map((seat) => ({
          busId,
          layoutVersion,
          ...seat,
        })),
      });

      await tx.bus.update({
        where: { id: busId },
        data: { activeSeatLayoutVersion: layoutVersion },
      });

      return {
        bus: {
          id: bus.id,
          busNumber: bus.busNumber,
        },
        layoutVersion,
        activeLayoutVersion: layoutVersion,
        seats: sortSeats(created),
      };
    },
    {
      maxWait: 5000,
      timeout: 10000,
    }
  );
}

export async function getBusSeatLayout(busId, requestedLayoutVersion) {
  const bus = await prisma.bus.findUnique({
    where: { id: busId },
    select: {
      id: true,
      busNumber: true,
      activeSeatLayoutVersion: true,
    },
  });

  if (!bus) {
    throw createServiceError("Bus not found", 404);
  }

  const layoutVersion =
    requestedLayoutVersion === undefined
      ? bus.activeSeatLayoutVersion
      : parseLayoutVersion(requestedLayoutVersion);

  const seats = await prisma.busSeat.findMany({
    where: {
      busId,
      layoutVersion,
    },
    orderBy: [
      { deck: "asc" },
      { rowNumber: "asc" },
      { columnNumber: "asc" },
      { seatNumber: "asc" },
    ],
  });

  if (requestedLayoutVersion !== undefined && seats.length === 0) {
    throw createServiceError(
      `Seat layout version ${layoutVersion} not found for this bus`,
      404
    );
  }

  return {
    bus: {
      id: bus.id,
      busNumber: bus.busNumber,
    },
    layoutVersion,
    activeLayoutVersion: bus.activeSeatLayoutVersion,
    isActiveLayout: layoutVersion === bus.activeSeatLayoutVersion,
    totalSeats: seats.length,
    activeSeats: seats.filter((seat) => seat.isActive).length,
    seats,
  };
}

export async function getBusSeatById(busId, seatId) {
  const seat = await prisma.busSeat.findFirst({
    where: {
      id: seatId,
      busId,
    },
    include: {
      bus: {
        select: {
          id: true,
          busNumber: true,
        },
      },
    },
  });

  if (!seat) {
    throw createServiceError("Seat not found for this bus", 404);
  }

  return seat;
}

export async function updateBusSeat(busId, seatId, data) {
  if (!data || Object.keys(data).length === 0) {
    throw createServiceError("At least one valid field is required", 400);
  }

  return prisma.$transaction(
    async (tx) => {
      await lockBus(tx, busId);

      const existing = await tx.busSeat.findFirst({
        where: {
          id: seatId,
          busId,
        },
      });

      if (!existing) {
        throw createServiceError("Seat not found for this bus", 404);
      }

      const seatNumber =
        data.seatNumber !== undefined
          ? normalizeSeatNumber(data.seatNumber)
          : existing.seatNumber;

      const rowNumber =
        data.rowNumber !== undefined
          ? parsePositiveCoordinate(data.rowNumber, "rowNumber")
          : existing.rowNumber;

      const columnNumber =
        data.columnNumber !== undefined
          ? parsePositiveCoordinate(
              data.columnNumber,
              "columnNumber"
            )
          : existing.columnNumber;

      const deck =
        data.deck !== undefined
          ? parseDeck(data.deck)
          : existing.deck;

      const seatType =
        data.seatType !== undefined
          ? parseSeatType(data.seatType)
          : existing.seatType;

      const metadataChanged =
        seatNumber !== existing.seatNumber ||
        rowNumber !== existing.rowNumber ||
        columnNumber !== existing.columnNumber ||
        deck !== existing.deck ||
        seatType !== existing.seatType;

      if (metadataChanged) {
        const inventoryCount = await tx.tripSeat.count({
          where: { busSeatId: seatId },
        });

        if (inventoryCount > 0) {
          throw createServiceError(
            "Seat is referenced by trip inventory and cannot be modified. Create a new layout version instead.",
            409
          );
        }
      }

      if (seatNumber !== existing.seatNumber) {
        const numberConflict = await tx.busSeat.findFirst({
          where: {
            busId,
            layoutVersion: existing.layoutVersion,
            seatNumber,
            id: { not: seatId },
          },
          select: { id: true },
        });

        if (numberConflict) {
          throw createServiceError(
            `Seat number "${seatNumber}" already exists in layout version ${existing.layoutVersion}`,
            409
          );
        }
      }

      const positionChanged =
        deck !== existing.deck ||
        rowNumber !== existing.rowNumber ||
        columnNumber !== existing.columnNumber;

      if (positionChanged) {
        const positionConflict = await tx.busSeat.findFirst({
          where: {
            busId,
            layoutVersion: existing.layoutVersion,
            deck,
            rowNumber,
            columnNumber,
            id: { not: seatId },
          },
          select: { id: true },
        });

        if (positionConflict) {
          throw createServiceError(
            `Seat position (deck ${deck}, row ${rowNumber}, column ${columnNumber}) already exists in layout version ${existing.layoutVersion}`,
            409
          );
        }
      }

      return tx.busSeat.update({
        where: { id: seatId },
        data: {
          seatNumber,
          rowNumber,
          columnNumber,
          deck,
          seatType,
        },
      });
    },
    {
      maxWait: 5000,
      timeout: 10000,
    }
  );
}

export async function setBusSeatActive(busId, seatId, isActive) {
  if (typeof isActive !== "boolean") {
    throw createServiceError("isActive must be a boolean", 400);
  }

  return prisma.$transaction(
    async (tx) => {
      await lockBus(tx, busId);

      const seat = await tx.busSeat.findFirst({
        where: {
          id: seatId,
          busId,
        },
      });

      if (!seat) {
        throw createServiceError("Seat not found for this bus", 404);
      }

      if (seat.isActive === isActive) {
        return seat;
      }

      // Deactivation is always safe: it only affects future inventory
      // initialization and makes existing inventory non-bookable. Existing
      // trip inventory rows are intentionally preserved.
      return tx.busSeat.update({
        where: { id: seatId },
        data: { isActive },
      });
    },
    {
      maxWait: 5000,
      timeout: 10000,
    }
  );
}
