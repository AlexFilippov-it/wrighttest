CREATE TABLE "FailureRunFact" (
  "runId" TEXT NOT NULL, "projectId" TEXT NOT NULL, "environmentId" TEXT, "checkId" TEXT NOT NULL,
  "suiteId" TEXT, "source" TEXT NOT NULL, "checkRevision" TEXT, "comparisonKey" TEXT, "comparisonMetadata" JSONB,
  "verdict" TEXT NOT NULL DEFAULT 'PENDING', "capturedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "finishedAt" TIMESTAMP(3), CONSTRAINT "FailureRunFact_pkey" PRIMARY KEY ("runId")
);
CREATE INDEX "FailureRunFact_scope_comparison_finished_idx" ON "FailureRunFact"("projectId","environmentId","checkId","comparisonKey","finishedAt");
CREATE INDEX "FailureRunFact_projectId_verdict_finishedAt_idx" ON "FailureRunFact"("projectId","verdict","finishedAt");
CREATE TABLE "FailureGroup" (
  "id" TEXT NOT NULL, "projectId" TEXT NOT NULL, "environmentId" TEXT, "checkId" TEXT NOT NULL,
  "fingerprint" TEXT NOT NULL, "comparisonKey" TEXT, "checkRevision" TEXT, "stepIndex" INTEGER,
  "code" TEXT NOT NULL, "category" TEXT NOT NULL, "confidence" TEXT NOT NULL, "facts" JSONB NOT NULL,
  "state" TEXT NOT NULL DEFAULT 'OPEN', "episode" INTEGER NOT NULL DEFAULT 1, "revision" INTEGER NOT NULL DEFAULT 1,
  "firstSeen" TIMESTAMP(3) NOT NULL, "lastSeen" TIMESTAMP(3) NOT NULL, "count" INTEGER NOT NULL DEFAULT 1,
  "lastRunId" TEXT NOT NULL, "lastSource" TEXT NOT NULL, "stateUpdatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "FailureGroup_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "FailureGroup_fingerprint_key" ON "FailureGroup"("fingerprint");
CREATE INDEX "FailureGroup_projectId_lastSeen_id_idx" ON "FailureGroup"("projectId","lastSeen","id");
CREATE INDEX "FailureGroup_projectId_state_lastSeen_idx" ON "FailureGroup"("projectId","state","lastSeen");
CREATE INDEX "FailureGroup_projectId_environmentId_checkId_idx" ON "FailureGroup"("projectId","environmentId","checkId");
CREATE INDEX "FailureGroup_projectId_count_id_idx" ON "FailureGroup"("projectId","count","id");
CREATE TABLE "FailureOccurrence" (
  "runId" TEXT NOT NULL, "groupId" TEXT NOT NULL, "projectId" TEXT NOT NULL, "environmentId" TEXT,
  "stepIndex" INTEGER, "occurredAt" TIMESTAMP(3) NOT NULL, "source" TEXT NOT NULL, "suiteId" TEXT,
  "code" TEXT NOT NULL, "facts" JSONB NOT NULL, CONSTRAINT "FailureOccurrence_pkey" PRIMARY KEY ("runId")
);
CREATE INDEX "FailureOccurrence_groupId_occurredAt_runId_idx" ON "FailureOccurrence"("groupId","occurredAt","runId");
CREATE INDEX "FailureOccurrence_projectId_source_occurredAt_idx" ON "FailureOccurrence"("projectId","source","occurredAt");
CREATE INDEX "FailureOccurrence_projectId_suiteId_occurredAt_idx" ON "FailureOccurrence"("projectId","suiteId","occurredAt");
CREATE TABLE "FailureGroupAudit" (
  "id" TEXT NOT NULL, "groupId" TEXT NOT NULL, "projectId" TEXT NOT NULL, "state" TEXT NOT NULL,
  "reason" TEXT NOT NULL, "actorId" TEXT, "episode" INTEGER NOT NULL, "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "FailureGroupAudit_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "FailureGroupAudit_groupId_at_id_idx" ON "FailureGroupAudit"("groupId","at","id");
