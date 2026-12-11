-- Add access-token versioning for immediate global invalidation.
ALTER TABLE "Passenger" ADD COLUMN "tokenVersion" INTEGER NOT NULL DEFAULT 0;

-- CreateEnum
CREATE TYPE "VerificationChannel" AS ENUM ('EMAIL', 'PHONE');

-- CreateTable
CREATE TABLE "PassengerVerificationToken" (
    "id" SERIAL NOT NULL,
    "passengerId" INTEGER NOT NULL,
    "channel" "VerificationChannel" NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PassengerVerificationToken_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PassengerVerificationToken_tokenHash_key" ON "PassengerVerificationToken"("tokenHash");

-- CreateIndex
CREATE INDEX "PassengerVerificationToken_passengerId_channel_consumedAt_idx" ON "PassengerVerificationToken"("passengerId", "channel", "consumedAt");

-- CreateIndex
CREATE INDEX "PassengerVerificationToken_expiresAt_idx" ON "PassengerVerificationToken"("expiresAt");

-- AddForeignKey
ALTER TABLE "PassengerVerificationToken" ADD CONSTRAINT "PassengerVerificationToken_passengerId_fkey" FOREIGN KEY ("passengerId") REFERENCES "Passenger"("id") ON DELETE CASCADE ON UPDATE CASCADE;
