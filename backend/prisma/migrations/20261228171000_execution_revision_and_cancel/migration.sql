ALTER TABLE "TestRun" ADD COLUMN "definitionBinding" TEXT, ADD COLUMN "executionSource" TEXT;
ALTER TABLE "SuiteRun" ADD COLUMN "revisionBindings" JSONB, ADD COLUMN "executionSource" TEXT;
ALTER TABLE "ExecutionInvocation" ADD COLUMN "cancelledAt" TIMESTAMP(3);
