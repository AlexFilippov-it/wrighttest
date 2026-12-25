-- Configuration only. No existing environment is opted in or backfilled.
CREATE UNIQUE INDEX "Environment_projectId_id_key" ON "Environment"("projectId", "id");

CREATE TABLE "SecurityConfiguration" (
    "projectId" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "origins" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "expiresAt" TIMESTAMP(3),
    "projectConcurrency" INTEGER NOT NULL DEFAULT 1,
    "originConcurrency" INTEGER NOT NULL DEFAULT 1,
    "projectRequestsPerMinute" INTEGER NOT NULL DEFAULT 10,
    "originRequestsPerMinute" INTEGER NOT NULL DEFAULT 5,
    "requestBudget" INTEGER NOT NULL DEFAULT 20,
    "runTimeoutMs" INTEGER NOT NULL DEFAULT 60000,
    "requestTimeoutMs" INTEGER NOT NULL DEFAULT 5000,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "updatedById" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SecurityConfiguration_pkey" PRIMARY KEY ("projectId", "environmentId"),
    CONSTRAINT "SecurityConfiguration_revision_check" CHECK ("revision" >= 1),
    CONSTRAINT "SecurityConfiguration_origins_check" CHECK (
      cardinality("origins") <= 32 AND array_position("origins", NULL) IS NULL
      AND (NOT "enabled" OR (cardinality("origins") > 0 AND "expiresAt" IS NOT NULL))
    ),
    CONSTRAINT "SecurityConfiguration_limits_check" CHECK (
      "projectConcurrency" BETWEEN 1 AND 4 AND "originConcurrency" BETWEEN 1 AND 2
      AND "projectRequestsPerMinute" BETWEEN 1 AND 120 AND "originRequestsPerMinute" BETWEEN 1 AND 60
      AND "requestBudget" BETWEEN 1 AND 200 AND "runTimeoutMs" BETWEEN 1 AND 300000
      AND "requestTimeoutMs" BETWEEN 1 AND 30000
      AND "originConcurrency" <= "projectConcurrency"
      AND "originRequestsPerMinute" <= "projectRequestsPerMinute"
      AND "requestTimeoutMs" <= "runTimeoutMs"
    )
);

ALTER TABLE "SecurityConfiguration"
  ADD CONSTRAINT "SecurityConfiguration_projectId_environmentId_fkey"
  FOREIGN KEY ("projectId", "environmentId") REFERENCES "Environment"("projectId", "id")
  ON DELETE CASCADE ON UPDATE RESTRICT;
