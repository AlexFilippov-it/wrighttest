ALTER TABLE "ApiToken"
  ADD COLUMN "profile" TEXT NOT NULL DEFAULT 'GENERAL',
  ADD COLUMN "securityProjectId" TEXT,
  ADD COLUMN "securityEnvironmentId" TEXT;
ALTER TABLE "ApiToken" ADD CONSTRAINT "ApiToken_profile_scope_check" CHECK (
  ("profile"='GENERAL' AND "securityProjectId" IS NULL AND "securityEnvironmentId" IS NULL) OR
  ("profile"='SECURITY_READ' AND "securityProjectId" IS NOT NULL AND "securityEnvironmentId" IS NOT NULL
    AND "expiresAt" IS NOT NULL AND "expiresAt" > "createdAt" AND "expiresAt" <= "createdAt" + INTERVAL '30 days')
);
CREATE INDEX "ApiToken_securityProjectId_securityEnvironmentId_profile_idx"
  ON "ApiToken"("securityProjectId","securityEnvironmentId","profile");
ALTER TABLE "ApiToken" ADD CONSTRAINT "ApiToken_securityProjectId_securityEnvironmentId_fkey"
  FOREIGN KEY ("securityProjectId","securityEnvironmentId") REFERENCES "Environment"("projectId","id")
  ON DELETE CASCADE ON UPDATE RESTRICT;
