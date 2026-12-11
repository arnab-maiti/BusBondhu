import { prisma } from "../config/database.js";

function parseTripId(value) {
  const tripId = Number(value);

  return Number.isSafeInteger(tripId) && tripId > 0 ? tripId : null;
}

export function getTripSeatRoom(tripId) {
  return `trip:${tripId}:seats`;
}

export function initSeatSocket(io) {
  io.on("connection", (socket) => {
    socket.on(
      "subscribeToTripSeats",
      async (rawTripId, callback) => {
        const respond =
          typeof callback === "function" ? callback : () => {};

        try {
          const tripId = parseTripId(rawTripId);

          if (!tripId) {
            return respond({
              success: false,
              message: "Invalid trip ID",
            });
          }

          const trip = await prisma.trip.findUnique({
            where: { id: tripId },
            select: { id: true },
          });

          if (!trip) {
            return respond({
              success: false,
              message: "Trip not found",
            });
          }

          await socket.join(getTripSeatRoom(tripId));

          return respond({
            success: true,
            tripId,
            room: getTripSeatRoom(tripId),
            message: "Subscribed to trip seat updates",
          });
        } catch (error) {
          console.error("Trip seat subscription failed:", error);

          return respond({
            success: false,
            message: "Unable to subscribe to trip seat updates",
          });
        }
      }
    );

    socket.on(
      "unsubscribeFromTripSeats",
      async (rawTripId, callback) => {
        const respond =
          typeof callback === "function" ? callback : () => {};
        const tripId = parseTripId(rawTripId);

        if (!tripId) {
          return respond({
            success: false,
            message: "Invalid trip ID",
          });
        }

        await socket.leave(getTripSeatRoom(tripId));

        return respond({
          success: true,
          tripId,
          message: "Unsubscribed from trip seat updates",
        });
      }
    );
  });
}

// Minimal, non-sensitive payload. Passenger or booking details must never be
// added here because the room is publicly subscribable.
export function broadcastSeatAvailabilityUpdated(
  io,
  { tripId, seatId, seatNumber, status, bookable, updatedAt }
) {
  if (!io) {
    return false;
  }

  io.to(getTripSeatRoom(tripId)).emit("seatAvailabilityUpdated", {
    tripId,
    seatId,
    seatNumber,
    status,
    bookable,
    updatedAt: updatedAt ?? new Date().toISOString(),
  });

  return true;
}

export function broadcastSeatInventoryInitialized(
  io,
  { tripId, layoutVersion, totalSeats, initializedAt }
) {
  if (!io) {
    return false;
  }

  io.to(getTripSeatRoom(tripId)).emit("seatInventoryInitialized", {
    tripId,
    layoutVersion,
    totalSeats,
    initializedAt: initializedAt ?? new Date().toISOString(),
  });

  return true;
}

export default initSeatSocket;
