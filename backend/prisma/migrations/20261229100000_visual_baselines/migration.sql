CREATE TABLE "VisualBaseline" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "projectId" TEXT NOT NULL,
  "environmentId" TEXT NOT NULL,
  "checkId" TEXT NOT NULL,
  "stepInstanceId" TEXT NOT NULL,
  "activeVersionId" TEXT,
  "revision" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE UNIQUE INDEX "VisualBaseline_projectId_environmentId_checkId_stepInstanceId_key" ON "VisualBaseline"("projectId","environmentId","checkId","stepInstanceId");
CREATE INDEX "VisualBaseline_projectId_environmentId_idx" ON "VisualBaseline"("projectId","environmentId");
CREATE TABLE "VisualBaselineVersion" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "baselineId" TEXT NOT NULL REFERENCES "VisualBaseline"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "version" INTEGER NOT NULL,
  "sha256" TEXT NOT NULL,
  "filename" TEXT NOT NULL,
  "imageBytes" INTEGER NOT NULL,
  "profile" JSONB NOT NULL,
  "sourceRunId" TEXT NOT NULL,
  "sourceStepIndex" INTEGER NOT NULL,
  "authorId" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "VisualBaselineVersion_baselineId_version_key" ON "VisualBaselineVersion"("baselineId","version");
CREATE TABLE "VisualCapture" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "projectId" TEXT NOT NULL,
  "environmentId" TEXT NOT NULL,
  "checkId" TEXT NOT NULL,
  "stepInstanceId" TEXT NOT NULL,
  "runId" TEXT NOT NULL,
  "stepIndex" INTEGER NOT NULL,
  "status" TEXT NOT NULL,
  "baselineVersionId" TEXT,
  "profile" JSONB NOT NULL,
  "diffPixels" INTEGER,
  "diffRatio" DOUBLE PRECISION,
  "totalPixels" INTEGER,
  "actualFilename" TEXT NOT NULL,
  "actualSha256" TEXT NOT NULL,
  "actualBytes" INTEGER NOT NULL,
  "diffFilename" TEXT,
  "diffSha256" TEXT,
  "diffBytes" INTEGER,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL
);
CREATE UNIQUE INDEX "VisualCapture_runId_stepIndex_key" ON "VisualCapture"("runId","stepIndex");
CREATE INDEX "VisualCapture_projectId_environmentId_checkId_stepInstanceId_idx" ON "VisualCapture"("projectId","environmentId","checkId","stepInstanceId");
CREATE INDEX "VisualCapture_expiresAt_idx" ON "VisualCapture"("expiresAt");
CREATE TABLE "VisualBaselineAudit" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "baselineId" TEXT NOT NULL REFERENCES "VisualBaseline"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "actorId" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "versionId" TEXT NOT NULL,
  "previousVersionId" TEXT,
  "reason" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "VisualBaselineAudit_baselineId_createdAt_idx" ON "VisualBaselineAudit"("baselineId","createdAt");
