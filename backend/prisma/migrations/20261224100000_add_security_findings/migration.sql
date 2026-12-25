ALTER TABLE "SecurityResult" ADD COLUMN "observationId" TEXT, ADD COLUMN "observedAt" TIMESTAMP(3);
ALTER TABLE "SecurityResult" ADD CONSTRAINT "SecurityResult_observationId_fkey" FOREIGN KEY ("observationId") REFERENCES "SecurityObservation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "SecurityResult_endpointId_ruleId_observedAt_createdAt_idx" ON "SecurityResult"("endpointId","ruleId","observedAt","createdAt");

CREATE TABLE "SecurityFinding" (
  "id" TEXT NOT NULL, "endpointId" TEXT NOT NULL, "ruleId" TEXT NOT NULL, "severity" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'DETECTED', "firstDetectedAt" TIMESTAMP(3) NOT NULL, "lastDetectedAt" TIMESTAMP(3) NOT NULL,
  "occurrences" INTEGER NOT NULL DEFAULT 1, "lastFailRunId" TEXT NOT NULL, "lastResultId" TEXT, "lastFailResultId" TEXT, "latestPassResultId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SecurityFinding_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SecurityFinding_status_check" CHECK ("status" IN ('DETECTED','CONFIRMED','RESOLVED','FALSE_POSITIVE','RISK_ACCEPTED')),
  CONSTRAINT "SecurityFinding_severity_check" CHECK ("severity" IN ('LOW','MEDIUM')),
  CONSTRAINT "SecurityFinding_occurrences_check" CHECK ("occurrences" >= 1 AND "lastDetectedAt" >= "firstDetectedAt")
);
CREATE UNIQUE INDEX "SecurityFinding_endpointId_ruleId_key" ON "SecurityFinding"("endpointId","ruleId");
CREATE INDEX "SecurityFinding_endpointId_status_idx" ON "SecurityFinding"("endpointId","status");
ALTER TABLE "SecurityFinding" ADD CONSTRAINT "SecurityFinding_endpointId_fkey" FOREIGN KEY ("endpointId") REFERENCES "SecurityEndpoint"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SecurityFinding" ADD CONSTRAINT "SecurityFinding_lastResultId_fkey" FOREIGN KEY ("lastResultId") REFERENCES "SecurityResult"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SecurityFinding" ADD CONSTRAINT "SecurityFinding_lastFailResultId_fkey" FOREIGN KEY ("lastFailResultId") REFERENCES "SecurityResult"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SecurityFinding" ADD CONSTRAINT "SecurityFinding_latestPassResultId_fkey" FOREIGN KEY ("latestPassResultId") REFERENCES "SecurityResult"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "SecurityFindingEvent" (
  "id" TEXT NOT NULL, "findingId" TEXT NOT NULL, "type" TEXT NOT NULL, "fromStatus" TEXT, "toStatus" TEXT NOT NULL,
  "reason" TEXT NOT NULL, "resultId" TEXT, "actorId" TEXT, "failRunId" TEXT, "occurredAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SecurityFindingEvent_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SecurityFindingEvent_type_check" CHECK ("type" IN ('DETECTED','RECURRENCE','REOPENED','RECHECK_PASSED','STATUS_CHANGED')),
  CONSTRAINT "SecurityFindingEvent_status_check" CHECK ("toStatus" IN ('DETECTED','CONFIRMED','RESOLVED','FALSE_POSITIVE','RISK_ACCEPTED') AND ("fromStatus" IS NULL OR "fromStatus" IN ('DETECTED','CONFIRMED','RESOLVED','FALSE_POSITIVE','RISK_ACCEPTED'))),
  CONSTRAINT "SecurityFindingEvent_reason_check" CHECK ("reason" IN ('RULE_FAILED','NEW_FAILURE','NEW_FAILURE_AFTER_RESOLUTION','RECHECK_PASSED','CONFIRMED_REVIEW','FALSE_POSITIVE_REVIEW','RISK_ACCEPTED_REVIEW','SUCCESSFUL_RECHECK','RETRIAGE'))
);
CREATE UNIQUE INDEX "SecurityFindingEvent_findingId_failRunId_key" ON "SecurityFindingEvent"("findingId","failRunId");
CREATE INDEX "SecurityFindingEvent_findingId_createdAt_idx" ON "SecurityFindingEvent"("findingId","createdAt");
CREATE INDEX "SecurityFindingEvent_occurredAt_idx" ON "SecurityFindingEvent"("occurredAt");
ALTER TABLE "SecurityFindingEvent" ADD CONSTRAINT "SecurityFindingEvent_findingId_fkey" FOREIGN KEY ("findingId") REFERENCES "SecurityFinding"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SecurityFindingEvent" ADD CONSTRAINT "SecurityFindingEvent_resultId_fkey" FOREIGN KEY ("resultId") REFERENCES "SecurityResult"("id") ON DELETE SET NULL ON UPDATE CASCADE;
