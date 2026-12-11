-- CreateTable
-- Shared counter used by the authenticated change-password rate limiter.
-- The primary-key upsert in the store is atomic across Node processes.
CREATE TABLE "PasswordChangeRateLimit" (
    "key" TEXT NOT NULL,
    "totalHits" INTEGER NOT NULL DEFAULT 0,
    "resetTime" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PasswordChangeRateLimit_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
-- Supports periodic cleanup of expired windows.
CREATE INDEX "PasswordChangeRateLimit_resetTime_idx" ON "PasswordChangeRateLimit"("resetTime");
