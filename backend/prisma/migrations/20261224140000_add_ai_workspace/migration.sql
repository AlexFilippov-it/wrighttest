
CREATE TABLE "AiWorkspaceSession" (
  "id" TEXT NOT NULL, "projectId" TEXT NOT NULL, "environmentId" TEXT NOT NULL, "ownerId" TEXT NOT NULL,
  "title" TEXT NOT NULL, "providerId" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL, CONSTRAINT "AiWorkspaceSession_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "AiWorkspaceTask" (
  "id" TEXT NOT NULL, "sessionId" TEXT NOT NULL, "requestKey" TEXT NOT NULL, "actorId" TEXT NOT NULL,
  "prompt" TEXT NOT NULL, "targetUrl" TEXT NOT NULL, "expectedStatus" INTEGER NOT NULL,
  "scopeRevision" INTEGER NOT NULL, "providerId" TEXT NOT NULL, "providerRevision" INTEGER NOT NULL,
  "providerName" TEXT NOT NULL, "model" TEXT NOT NULL, "destination" TEXT NOT NULL, "language" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PLANNING', "plan" JSONB, "planVersion" TEXT, "steps" JSONB NOT NULL DEFAULT '[]',
  "checkId" TEXT, "runId" TEXT, "report" JSONB, "errorCode" TEXT, "modelCalls" INTEGER NOT NULL DEFAULT 0,
  "leaseToken" TEXT, "leaseUntil" TIMESTAMP(3), "deadlineAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AiWorkspaceTask_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "AiWorkspaceSession_projectId_environmentId_ownerId_updatedAt_idx" ON "AiWorkspaceSession"("projectId","environmentId","ownerId","updatedAt");
CREATE UNIQUE INDEX "AiWorkspaceTask_runId_key" ON "AiWorkspaceTask"("runId");
CREATE UNIQUE INDEX "AiWorkspaceTask_sessionId_requestKey_key" ON "AiWorkspaceTask"("sessionId","requestKey");
CREATE INDEX "AiWorkspaceTask_sessionId_createdAt_idx" ON "AiWorkspaceTask"("sessionId","createdAt");
CREATE INDEX "AiWorkspaceTask_status_leaseUntil_idx" ON "AiWorkspaceTask"("status","leaseUntil");
ALTER TABLE "AiWorkspaceSession" ADD CONSTRAINT "AiWorkspaceSession_projectId_environmentId_fkey" FOREIGN KEY ("projectId","environmentId") REFERENCES "Environment"("projectId","id") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "AiWorkspaceTask" ADD CONSTRAINT "AiWorkspaceTask_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "AiWorkspaceSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;
