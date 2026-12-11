-- CreateEnum
CREATE TYPE "SeatType" AS ENUM ('SEATER', 'SLEEPER', 'SEMI_SLEEPER', 'LADIES', 'ACCESSIBLE');

-- CreateEnum
CREATE TYPE "SeatStatus" AS ENUM ('AVAILABLE', 'LOCKED', 'BOOKED', 'BLOCKED');

-- CreateTable
CREATE TABLE "BusSeat" (
    "id" SERIAL NOT NULL,
    "busId" INTEGER NOT NULL,
    "seatNumber" TEXT NOT NULL,
    "rowNumber" INTEGER NOT NULL,
    "columnNumber" INTEGER NOT NULL,
    "deck" INTEGER NOT NULL DEFAULT 1,
    "seatType" "SeatType" NOT NULL DEFAULT 'SEATER',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BusSeat_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TripSeat" (
    "id" SERIAL NOT NULL,
    "tripId" INTEGER NOT NULL,
    "busSeatId" INTEGER NOT NULL,
    "status" "SeatStatus" NOT NULL DEFAULT 'AVAILABLE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TripSeat_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BusSeat_busId_isActive_idx" ON "BusSeat"("busId", "isActive");

-- CreateIndex
CREATE INDEX "BusSeat_busId_seatType_idx" ON "BusSeat"("busId", "seatType");

-- CreateIndex
CREATE UNIQUE INDEX "BusSeat_busId_seatNumber_key" ON "BusSeat"("busId", "seatNumber");

-- CreateIndex
CREATE UNIQUE INDEX "BusSeat_busId_deck_rowNumber_columnNumber_key" ON "BusSeat"("busId", "deck", "rowNumber", "columnNumber");

-- CreateIndex
CREATE INDEX "TripSeat_tripId_status_idx" ON "TripSeat"("tripId", "status");

-- CreateIndex
CREATE INDEX "TripSeat_busSeatId_idx" ON "TripSeat"("busSeatId");

-- CreateIndex
CREATE UNIQUE INDEX "TripSeat_tripId_busSeatId_key" ON "TripSeat"("tripId", "busSeatId");

-- AddForeignKey
ALTER TABLE "BusSeat" ADD CONSTRAINT "BusSeat_busId_fkey" FOREIGN KEY ("busId") REFERENCES "Bus"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TripSeat" ADD CONSTRAINT "TripSeat_tripId_fkey" FOREIGN KEY ("tripId") REFERENCES "Trip"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TripSeat" ADD CONSTRAINT "TripSeat_busSeatId_fkey" FOREIGN KEY ("busSeatId") REFERENCES "BusSeat"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
