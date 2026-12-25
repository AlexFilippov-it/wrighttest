ALTER TABLE "AiWorkspaceTask" ADD COLUMN "workflow" JSONB, ADD COLUMN "suiteId" TEXT, ADD COLUMN "suiteRunId" TEXT, ADD COLUMN "scheduleId" TEXT;
ALTER TABLE "SuiteRun" ADD COLUMN "workspaceTaskRef" TEXT;
ALTER TABLE "Schedule" ADD COLUMN "timezone" TEXT, ADD COLUMN "workspaceTaskRef" TEXT;
