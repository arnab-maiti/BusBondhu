-- btree_gist is required to combine integer equality ("busId") with range
-- overlap (departure/arrival) in a single exclusion constraint.
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- Final database-level protection against overlapping active trips for the
-- same bus. The application still performs a friendly conflict check while
-- holding a Bus row lock; this constraint protects against bypasses.
ALTER TABLE "Trip"
  ADD CONSTRAINT "Trip_bus_time_no_overlap"
  EXCLUDE USING gist (
    "busId" WITH =,
    tsrange("departureTime", "arrivalTime", '[)') WITH &&
  )
  WHERE ("status" <> 'CANCELLED');

-- Direct SQL writes must also respect the schedule contract.
ALTER TABLE "Trip"
  ADD CONSTRAINT "Trip_arrival_after_departure"
  CHECK ("arrivalTime" > "departureTime");

-- journeyDate is stored as UTC midnight so date-range filters are stable.
ALTER TABLE "Trip"
  ADD CONSTRAINT "Trip_journeyDate_midnight"
  CHECK ("journeyDate" = date_trunc('day', "journeyDate"));

-- Supports trip-list ordering and date-range searches.
CREATE INDEX "Trip_journeyDate_departureTime_id_idx"
  ON "Trip" ("journeyDate", "departureTime", "id");

-- Supports same-bus conflict lookups.
CREATE INDEX "Trip_busId_departureTime_idx"
  ON "Trip" ("busId", "departureTime");
