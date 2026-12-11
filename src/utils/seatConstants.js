export const SEAT_TYPES = Object.freeze([
  "SEATER",
  "SLEEPER",
  "SEMI_SLEEPER",
  "LADIES",
  "ACCESSIBLE",
]);

export const SEAT_STATUSES = Object.freeze([
  "AVAILABLE",
  "LOCKED",
  "BOOKED",
  "BLOCKED",
]);

// Phase 4 only permits manual administrative transitions between these
// states. LOCKED and BOOKED are reserved for Phase 5 booking flows.
export const MANUAL_SEAT_STATUSES = Object.freeze([
  "AVAILABLE",
  "BLOCKED",
]);

// Seat inventory can only be initialized or manually adjusted while a trip is
// still operationally open. Terminal trip states are read-only for Phase 4.
export const SEAT_MANAGEABLE_TRIP_STATUSES = Object.freeze([
  "SCHEDULED",
  "BOARDING",
  "DELAYED",
]);

export const MIN_DECK = 1;
export const MAX_DECK = 2;

export function isValidSeatType(value) {
  return SEAT_TYPES.includes(value);
}

export function isValidSeatStatus(value) {
  return SEAT_STATUSES.includes(value);
}

export function isValidManualSeatStatus(value) {
  return MANUAL_SEAT_STATUSES.includes(value);
}

export function isSeatManageableTripStatus(value) {
  return SEAT_MANAGEABLE_TRIP_STATUSES.includes(value);
}
