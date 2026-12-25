ALTER TABLE "Project" ADD COLUMN "description" TEXT;
ALTER TABLE "AiWorkspaceSession" ADD COLUMN "contextConsent" JSONB;
ALTER TABLE "AiWorkspaceTask" ADD COLUMN "contextConsentRequired" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Environment" ADD COLUMN "baseUrl" TEXT;
ALTER TABLE "AiWorkspaceBootstrapIntent" ADD COLUMN "baseUrl" TEXT;
