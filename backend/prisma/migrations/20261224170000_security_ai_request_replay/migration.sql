-- Historical analyses have no request key; preserve every existing row.
ALTER TABLE "SecurityAiAnalysis"
  ADD COLUMN "requestKey" TEXT,
  ADD COLUMN "requestFingerprint" TEXT,
  ADD COLUMN "providerStatus" INTEGER,
  ADD COLUMN "providerCode" TEXT,
  ADD COLUMN "providerParam" TEXT;
CREATE UNIQUE INDEX "SecurityAiAnalysis_idempotency_key"
  ON "SecurityAiAnalysis"("projectId", "environmentId", "initiatedById", "requestKey");
