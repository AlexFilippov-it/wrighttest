CREATE TABLE "AiWorkspaceProjectTurn" (
  "id" TEXT NOT NULL, "projectId" TEXT NOT NULL, "ownerId" TEXT NOT NULL,
  "requestKey" TEXT NOT NULL, "prompt" TEXT NOT NULL, "answer" TEXT,
  "status" TEXT NOT NULL DEFAULT 'PENDING', "errorCode" TEXT,
  "providerId" TEXT NOT NULL, "providerRevision" INTEGER NOT NULL, "destination" TEXT NOT NULL,
  "rememberContext" BOOLEAN NOT NULL DEFAULT false, "deadlineAt" TIMESTAMP(3) NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AiWorkspaceProjectTurn_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AiWorkspaceProjectTurn_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "AiWorkspaceProjectTurn_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "AiWorkspaceProjectTurn_request_key" ON "AiWorkspaceProjectTurn"("projectId","ownerId","requestKey");
CREATE INDEX "AiWorkspaceProjectTurn_history" ON "AiWorkspaceProjectTurn"("projectId","ownerId","createdAt");
