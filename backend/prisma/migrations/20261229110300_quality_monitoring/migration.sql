CREATE TABLE "QualityMonitor" (
  "id" TEXT NOT NULL, "projectId" TEXT NOT NULL, "scheduleId" TEXT NOT NULL,
  "name" TEXT NOT NULL, "environmentId" TEXT NOT NULL, "targetKind" TEXT NOT NULL, "targetId" TEXT NOT NULL,
  "intervalMinutes" INTEGER NOT NULL, "timezone" TEXT NOT NULL, "failureThreshold" INTEGER NOT NULL DEFAULT 2, "recoveryThreshold" INTEGER NOT NULL DEFAULT 1,
  "destinations" JSONB NOT NULL DEFAULT '[]', "revision" INTEGER NOT NULL DEFAULT 1, "approvalVersion" TEXT,
  "state" TEXT NOT NULL DEFAULT 'UNKNOWN', "failureStreak" INTEGER NOT NULL DEFAULT 0, "successStreak" INTEGER NOT NULL DEFAULT 0,
  "watermarkAt" TIMESTAMP(3), "lastObservationAt" TIMESTAMP(3), "lastSuccessAt" TIMESTAMP(3), "latestOutcome" TEXT, "latestReason" TEXT,
  "activeIncidentId" TEXT, "notifiedIncidentId" TEXT, "maintenanceUntil" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "QualityMonitor_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "QualityMonitor_scheduleId_key" ON "QualityMonitor"("scheduleId");
CREATE INDEX "QualityMonitor_projectId_updatedAt_idx" ON "QualityMonitor"("projectId", "updatedAt");
ALTER TABLE "QualityMonitor" ADD CONSTRAINT "QualityMonitor_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "Schedule"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE TABLE "QualityMonitorTick" (
  "id" TEXT NOT NULL, "monitorId" TEXT NOT NULL, "revision" INTEGER NOT NULL, "occurrenceAt" TIMESTAMP(3) NOT NULL,
  "tokenId" TEXT, "invocationId" TEXT, "runId" TEXT, "startedAt" TIMESTAMP(3), "finishedAt" TIMESTAMP(3),
  "outcome" TEXT NOT NULL DEFAULT 'PENDING', "reason" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "QualityMonitorTick_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "QualityMonitorTick_monitorId_revision_occurrenceAt_key" ON "QualityMonitorTick"("monitorId", "revision", "occurrenceAt");
CREATE UNIQUE INDEX "QualityMonitorTick_invocationId_key" ON "QualityMonitorTick"("invocationId");
CREATE INDEX "QualityMonitorTick_monitorId_occurrenceAt_idx" ON "QualityMonitorTick"("monitorId", "occurrenceAt");
CREATE INDEX "QualityMonitorTick_outcome_createdAt_idx" ON "QualityMonitorTick"("outcome", "createdAt");
ALTER TABLE "QualityMonitorTick" ADD CONSTRAINT "QualityMonitorTick_monitorId_fkey" FOREIGN KEY ("monitorId") REFERENCES "QualityMonitor"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE TABLE "QualityMonitorIncident" (
  "id" TEXT NOT NULL, "monitorId" TEXT NOT NULL, "projectId" TEXT NOT NULL, "revision" INTEGER NOT NULL,
  "openingTickId" TEXT NOT NULL, "recoveryTickId" TEXT, "openedAt" TIMESTAMP(3) NOT NULL, "recoveredAt" TIMESTAMP(3), "supersededAt" TIMESTAMP(3),
  CONSTRAINT "QualityMonitorIncident_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "QualityMonitorIncident_openingTickId_key" ON "QualityMonitorIncident"("openingTickId");
CREATE UNIQUE INDEX "QualityMonitorIncident_recoveryTickId_key" ON "QualityMonitorIncident"("recoveryTickId");
CREATE INDEX "QualityMonitorIncident_monitorId_openedAt_idx" ON "QualityMonitorIncident"("monitorId", "openedAt");
CREATE INDEX "QualityMonitorIncident_projectId_openedAt_idx" ON "QualityMonitorIncident"("projectId", "openedAt");
ALTER TABLE "QualityMonitorIncident" ADD CONSTRAINT "QualityMonitorIncident_monitorId_fkey" FOREIGN KEY ("monitorId") REFERENCES "QualityMonitor"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE TABLE "QualityMonitorWindow" (
  "id" TEXT NOT NULL, "monitorId" TEXT NOT NULL, "revision" INTEGER NOT NULL, "cron" TEXT NOT NULL, "timezone" TEXT NOT NULL,
  "startedAt" TIMESTAMP(3) NOT NULL, "endedAt" TIMESTAMP(3), CONSTRAINT "QualityMonitorWindow_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "QualityMonitorWindow_monitorId_startedAt_idx" ON "QualityMonitorWindow"("monitorId", "startedAt");
ALTER TABLE "QualityMonitorWindow" ADD CONSTRAINT "QualityMonitorWindow_monitorId_fkey" FOREIGN KEY ("monitorId") REFERENCES "QualityMonitor"("id") ON DELETE CASCADE ON UPDATE CASCADE;
