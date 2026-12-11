-- CreateIndex
-- `replacedBySessionId` links a rotated session to its successor. Indexing it
-- lets family scoping walk the chain without adding or backfilling a familyId.
CREATE INDEX "PassengerSession_replacedBySessionId_idx" ON "PassengerSession"("replacedBySessionId");
