ALTER TABLE "SecurityConfiguration" ADD COLUMN "collectTraffic" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "SecurityEndpoint" (
  "id" TEXT NOT NULL, "projectId" TEXT NOT NULL, "environmentId" TEXT NOT NULL,
  "origin" TEXT NOT NULL, "method" TEXT NOT NULL, "path" TEXT NOT NULL,
  "sources" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[], "checkIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "lastObservedAt" TIMESTAMP(3), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SecurityEndpoint_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SecurityEndpoint_sources_check" CHECK ("sources" <@ ARRAY['manual','openapi','traffic']::TEXT[] AND cardinality("sources") <= 3),
  CONSTRAINT "SecurityEndpoint_checks_check" CHECK (cardinality("checkIds") <= 100)
);
CREATE UNIQUE INDEX "SecurityEndpoint_projectId_environmentId_origin_method_path_key" ON "SecurityEndpoint"("projectId","environmentId","origin","method","path");
CREATE INDEX "SecurityEndpoint_projectId_environmentId_lastObservedAt_idx" ON "SecurityEndpoint"("projectId","environmentId","lastObservedAt");
ALTER TABLE "SecurityEndpoint" ADD CONSTRAINT "SecurityEndpoint_projectId_environmentId_fkey" FOREIGN KEY ("projectId","environmentId") REFERENCES "Environment"("projectId","id") ON DELETE CASCADE ON UPDATE RESTRICT;

CREATE TABLE "SecurityObservation" (
  "id" TEXT NOT NULL, "endpointId" TEXT NOT NULL, "runId" TEXT NOT NULL, "checkId" TEXT NOT NULL,
  "metadata" JSONB NOT NULL, "observedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SecurityObservation_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SecurityObservation_endpointId_runId_key" ON "SecurityObservation"("endpointId","runId");
CREATE INDEX "SecurityObservation_endpointId_observedAt_idx" ON "SecurityObservation"("endpointId","observedAt");
ALTER TABLE "SecurityObservation" ADD CONSTRAINT "SecurityObservation_endpointId_fkey" FOREIGN KEY ("endpointId") REFERENCES "SecurityEndpoint"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "SecurityResult" (
  "id" TEXT NOT NULL, "endpointId" TEXT NOT NULL, "runId" TEXT, "category" TEXT NOT NULL,
  "ruleId" TEXT NOT NULL, "status" TEXT NOT NULL, "evidence" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SecurityResult_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SecurityResult_status_check" CHECK ("status" IN ('PASS','FAIL','NOT_TESTED','N/A'))
);
CREATE INDEX "SecurityResult_endpointId_createdAt_idx" ON "SecurityResult"("endpointId","createdAt");
ALTER TABLE "SecurityResult" ADD CONSTRAINT "SecurityResult_endpointId_fkey" FOREIGN KEY ("endpointId") REFERENCES "SecurityEndpoint"("id") ON DELETE CASCADE ON UPDATE CASCADE;
