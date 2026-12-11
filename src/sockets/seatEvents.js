import {
  broadcastSeatAvailabilityUpdated,
} from "./seat.socket.js";

// Services run outside the HTTP request lifecycle, so they cannot reach the
// Socket.IO instance through req.app. The server wires the instance once at
// startup and services publish through this module only after their database
// transaction has committed.
let seatEventsIo = null;

export function setSeatEventsIo(io) {
  seatEventsIo = io ?? null;
}

export function hasSeatEventsIo() {
  return seatEventsIo !== null;
}

export function emitSeatAvailabilityUpdates(events) {
  if (!seatEventsIo || !Array.isArray(events) || events.length === 0) {
    return 0;
  }

  let emitted = 0;

  for (const event of events) {
    if (broadcastSeatAvailabilityUpdated(seatEventsIo, event)) {
      emitted += 1;
    }
  }

  return emitted;
}

export default emitSeatAvailabilityUpdates;
