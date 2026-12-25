CREATE TABLE "AiWorkspaceLocatorRepair" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "projectId" TEXT NOT NULL,
  "environmentId" TEXT NOT NULL,
  "checkId" TEXT NOT NULL,
  "sourceRunId" TEXT NOT NULL,
  "actorId" TEXT NOT NULL,
  "stepIndex" INTEGER NOT NULL,
  "before" TEXT NOT NULL,
  "after" TEXT NOT NULL,
  "beforeVersion" TEXT NOT NULL,
  "appliedVersion" TEXT,
  "planVersion" TEXT NOT NULL,
  "scopeRevision" INTEGER NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PROPOSED',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "appliedAt" TIMESTAMP(3),
  "rolledBackAt" TIMESTAMP(3),
  CONSTRAINT "AiWorkspaceLocatorRepair_environment_fkey" FOREIGN KEY ("projectId","environmentId") REFERENCES "Environment"("projectId","id") ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT "AiWorkspaceLocatorRepair_checkId_fkey" FOREIGN KEY ("checkId") REFERENCES "Test"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "AiWorkspaceLocatorRepair_scope_check_created_idx" ON "AiWorkspaceLocatorRepair"("projectId","environmentId","checkId","createdAt");
CREATE INDEX "AiWorkspaceLocatorRepair_sourceRunId_actorId_idx" ON "AiWorkspaceLocatorRepair"("sourceRunId","actorId");
