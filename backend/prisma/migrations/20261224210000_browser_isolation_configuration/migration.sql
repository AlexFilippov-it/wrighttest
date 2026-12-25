-- Declarative permission only. No existing environment is opted in or backfilled.
CREATE TABLE "BrowserIsolationConfiguration" (
    "projectId" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "origins" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "dependencyOrigins" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "expiresAt" TIMESTAMP(3),
    "requestBudget" INTEGER NOT NULL DEFAULT 20,
    "requestTimeoutMs" INTEGER NOT NULL DEFAULT 5000,
    "runTimeoutMs" INTEGER NOT NULL DEFAULT 60000,
    "maxConcurrency" INTEGER NOT NULL DEFAULT 1,
    "allowSavedAuthentication" BOOLEAN NOT NULL DEFAULT false,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "updatedById" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "BrowserIsolationConfiguration_pkey" PRIMARY KEY ("projectId", "environmentId"),
    CONSTRAINT "BrowserIsolationConfiguration_rev_check" CHECK ("revision" >= 1),
    CONSTRAINT "BrowserIsolationConfiguration_origins_check" CHECK (
      cardinality("origins") <= 16 AND cardinality("dependencyOrigins") <= 16
      AND array_position("origins", NULL) IS NULL AND array_position("dependencyOrigins", NULL) IS NULL
      AND NOT ("origins" && "dependencyOrigins")
      AND (NOT "enabled" OR (cardinality("origins") > 0 AND "expiresAt" IS NOT NULL))
    ),
    CONSTRAINT "BrowserIsolationConfiguration_limits_check" CHECK (
      "requestBudget" BETWEEN 1 AND 200 AND "requestTimeoutMs" BETWEEN 1 AND 30000
      AND "runTimeoutMs" BETWEEN 1 AND 300000 AND "requestTimeoutMs" <= "runTimeoutMs"
      AND "maxConcurrency" = 1
    ),
    CONSTRAINT "BrowserIsolationConfiguration_projectId_environmentId_fkey"
      FOREIGN KEY ("projectId", "environmentId") REFERENCES "Environment"("projectId", "id")
      ON DELETE CASCADE ON UPDATE RESTRICT
);
