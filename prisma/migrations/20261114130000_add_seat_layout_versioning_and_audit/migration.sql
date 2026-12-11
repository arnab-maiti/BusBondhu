-- Add layout versioning. Existing layouts become version 1 for every bus.
ALTER TABLE "Bus" ADD COLUMN "activeSeatLayoutVersion" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "BusSeat" ADD COLUMN "layoutVersion" INTEGER NOT NULL DEFAULT 1;

-- Uniqueness is now scoped to one layout version, so a new layout version can
-- reuse seat numbers and positions without touching historical versions.
DROP INDEX "BusSeat_busId_seatNumber_key";
DROP INDEX "BusSeat_busId_deck_rowNumber_columnNumber_key";
DROP INDEX "BusSeat_busId_isActive_idx";
DROP INDEX "BusSeat_busId_seatType_idx";

CREATE UNIQUE INDEX "BusSeat_busId_layoutVersion_seatNumber_key"
    ON "BusSeat"("busId", "layoutVersion", "seatNumber");
CREATE UNIQUE INDEX "BusSeat_busId_layoutVersion_deck_rowNumber_columnNumber_key"
    ON "BusSeat"("busId", "layoutVersion", "deck", "rowNumber", "columnNumber");
CREATE INDEX "BusSeat_busId_layoutVersion_isActive_idx"
    ON "BusSeat"("busId", "layoutVersion", "isActive");
CREATE INDEX "BusSeat_busId_layoutVersion_seatType_idx"
    ON "BusSeat"("busId", "layoutVersion", "seatType");

-- Durable audit trail for administrative seat-status changes.
CREATE TABLE "SeatStatusAudit" (
    "id" SERIAL NOT NULL,
    "tripSeatId" INTEGER NOT NULL,
    "previousStatus" "SeatStatus" NOT NULL,
    "newStatus" "SeatStatus" NOT NULL,
    "actor" TEXT NOT NULL DEFAULT 'ADMIN_API_KEY',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SeatStatusAudit_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SeatStatusAudit_tripSeatId_createdAt_idx"
    ON "SeatStatusAudit"("tripSeatId", "createdAt");

ALTER TABLE "SeatStatusAudit"
    ADD CONSTRAINT "SeatStatusAudit_tripSeatId_fkey"
    FOREIGN KEY ("tripSeatId") REFERENCES "TripSeat"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

-- Enforce at the database level that trip inventory can only reference a
-- physical seat belonging to the trip's assigned bus. Application checks remain
-- in place for clear API errors; this trigger is the final integrity guard.
CREATE OR REPLACE FUNCTION "assert_trip_seat_bus_match"() RETURNS trigger AS $$
DECLARE
    trip_bus_id INTEGER;
    seat_bus_id INTEGER;
BEGIN
    SELECT "busId" INTO trip_bus_id
    FROM "Trip"
    WHERE "id" = NEW."tripId";

    SELECT "busId" INTO seat_bus_id
    FROM "BusSeat"
    WHERE "id" = NEW."busSeatId";

    IF trip_bus_id IS NULL
        OR seat_bus_id IS NULL
        OR trip_bus_id <> seat_bus_id THEN
        RAISE EXCEPTION 'TripSeat seat must belong to the trip bus'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "TripSeat_bus_match_trigger"
    BEFORE INSERT OR UPDATE OF "tripId", "busSeatId" ON "TripSeat"
    FOR EACH ROW
    EXECUTE FUNCTION "assert_trip_seat_bus_match"();
