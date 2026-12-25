CREATE TABLE "AiProvider" (
  "id" TEXT NOT NULL, "name" TEXT NOT NULL, "preset" TEXT NOT NULL, "baseUrl" TEXT NOT NULL,
  "model" TEXT NOT NULL, "encryptedApiKey" TEXT, "timeoutMs" INTEGER NOT NULL DEFAULT 60000,
  "maxTokens" INTEGER NOT NULL DEFAULT 2048, "revision" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AiProvider_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "InstanceSettings" ADD COLUMN "defaultAiProviderId" TEXT;
ALTER TABLE "InstanceSettings" ADD CONSTRAINT "InstanceSettings_defaultAiProviderId_fkey" FOREIGN KEY ("defaultAiProviderId") REFERENCES "AiProvider"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Project" ADD COLUMN "securityAiProviderId" TEXT;
ALTER TABLE "Project" ADD CONSTRAINT "Project_securityAiProviderId_fkey" FOREIGN KEY ("securityAiProviderId") REFERENCES "AiProvider"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE TABLE "SecurityAiAnalysis" (
  "id" TEXT NOT NULL, "projectId" TEXT NOT NULL, "environmentId" TEXT NOT NULL,
  "initiatedById" TEXT NOT NULL, "providerId" TEXT NOT NULL, "providerName" TEXT NOT NULL,
  "model" TEXT NOT NULL, "destination" TEXT NOT NULL, "status" TEXT NOT NULL DEFAULT 'RUNNING',
  "contextOffset" INTEGER NOT NULL, "endpointCount" INTEGER NOT NULL, "contextVersion" TEXT NOT NULL,
  "result" JSONB, "errorCode" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "deadlineAt" TIMESTAMP(3) NOT NULL, "finishedAt" TIMESTAMP(3),
  CONSTRAINT "SecurityAiAnalysis_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SecurityAiAnalysis_projectId_environmentId_fkey" FOREIGN KEY ("projectId","environmentId") REFERENCES "Environment"("projectId","id") ON DELETE CASCADE ON UPDATE RESTRICT
);
CREATE INDEX "SecurityAiAnalysis_projectId_environmentId_createdAt_idx" ON "SecurityAiAnalysis"("projectId","environmentId","createdAt");
CREATE INDEX "SecurityAiAnalysis_status_deadlineAt_idx" ON "SecurityAiAnalysis"("status","deadlineAt");
