ALTER TABLE "ApiToken" ADD COLUMN "ciScope" JSONB;
ALTER TABLE "TestRun" ADD COLUMN "executionInvocationId" TEXT, ADD COLUMN "failureKind" TEXT;
ALTER TABLE "SuiteRun" ADD COLUMN "executionInvocationId" TEXT;
CREATE UNIQUE INDEX "TestRun_executionInvocationId_key" ON "TestRun"("executionInvocationId");
CREATE UNIQUE INDEX "SuiteRun_executionInvocationId_key" ON "SuiteRun"("executionInvocationId");
CREATE TABLE "ExecutionInvocation" (
 "id" TEXT NOT NULL, "tokenId" TEXT NOT NULL, "actorId" TEXT NOT NULL, "projectId" TEXT NOT NULL,
 "environmentId" TEXT NOT NULL, "kind" TEXT NOT NULL, "targetId" TEXT NOT NULL,
 "idempotencyKey" TEXT NOT NULL, "payloadHash" TEXT NOT NULL, "binding" TEXT NOT NULL,
 "scopeRevision" INTEGER NOT NULL, "metadata" JSONB NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "ExecutionInvocation_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ExecutionInvocation_tokenId_idempotencyKey_key" ON "ExecutionInvocation"("tokenId","idempotencyKey");
CREATE INDEX "ExecutionInvocation_projectId_environmentId_targetId_idx" ON "ExecutionInvocation"("projectId","environmentId","targetId");
CREATE TABLE "ExecutionAudit" (
 "id" TEXT NOT NULL, "projectId" TEXT NOT NULL, "actorId" TEXT NOT NULL, "action" TEXT NOT NULL,
 "targetId" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "ExecutionAudit_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ExecutionAudit_projectId_createdAt_idx" ON "ExecutionAudit"("projectId","createdAt");
