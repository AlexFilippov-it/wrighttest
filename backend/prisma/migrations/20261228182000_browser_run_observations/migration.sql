CREATE TABLE "BrowserRunObservation" (
  "runId" TEXT PRIMARY KEY,
  "capturedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "state" TEXT NOT NULL CHECK ("state" IN ('AVAILABLE','PARTIAL')),
  "entries" JSONB NOT NULL,
  CONSTRAINT "BrowserRunObservation_runId_fkey" FOREIGN KEY ("runId") REFERENCES "TestRun"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "BrowserRunObservation_expiresAt_idx" ON "BrowserRunObservation"("expiresAt");
