CREATE TABLE "ApiImportPreview" (
  "id" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "environmentId" TEXT,
  "format" TEXT NOT NULL,
  "version" TEXT NOT NULL,
  "operations" JSONB NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "appliedAt" TIMESTAMP(3),
  "applyDigest" TEXT,
  "applyResult" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ApiImportPreview_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ApiImportPreview_projectId_userId_environmentId_createdAt_idx" ON "ApiImportPreview"("projectId", "userId", "environmentId", "createdAt");
CREATE INDEX "ApiImportPreview_expiresAt_idx" ON "ApiImportPreview"("expiresAt");
ALTER TABLE "ApiImportPreview" ADD CONSTRAINT "ApiImportPreview_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
