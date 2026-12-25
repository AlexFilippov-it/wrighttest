CREATE TABLE "AiWorkspaceBootstrapIntent" (
    "id" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "requestKey" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "projectId" TEXT,
    "projectName" TEXT NOT NULL,
    "environmentName" TEXT NOT NULL,
    "planVersion" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'AWAITING_CONFIRMATION',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "resultProjectId" TEXT,
    "resultEnvironmentId" TEXT,
    "resultSessionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AiWorkspaceBootstrapIntent_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AiWorkspaceBootstrapIntent_actorId_requestKey_key" ON "AiWorkspaceBootstrapIntent"("actorId", "requestKey");
CREATE INDEX "AiWorkspaceBootstrapIntent_actorId_expiresAt_idx" ON "AiWorkspaceBootstrapIntent"("actorId", "expiresAt");
ALTER TABLE "AiWorkspaceBootstrapIntent" ADD CONSTRAINT "AiWorkspaceBootstrapIntent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
