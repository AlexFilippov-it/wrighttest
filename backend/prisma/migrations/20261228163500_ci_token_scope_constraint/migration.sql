ALTER TABLE "ApiToken" DROP CONSTRAINT "ApiToken_profile_scope_check";
ALTER TABLE "ApiToken" ADD CONSTRAINT "ApiToken_profile_scope_check" CHECK (
  ("profile"='GENERAL' AND "securityProjectId" IS NULL AND "securityEnvironmentId" IS NULL AND "ciScope" IS NULL) OR
  ("profile"='SECURITY_READ' AND "securityProjectId" IS NOT NULL AND "securityEnvironmentId" IS NOT NULL AND "ciScope" IS NULL
    AND "expiresAt" IS NOT NULL AND "expiresAt" > "createdAt" AND "expiresAt" <= "createdAt" + INTERVAL '30 days') OR
  ("profile"='CI_EXECUTION' AND "securityProjectId" IS NULL AND "securityEnvironmentId" IS NULL AND "ciScope" IS NOT NULL
    AND jsonb_typeof("ciScope")='object' AND "expiresAt" IS NOT NULL AND "expiresAt" > "createdAt" AND "expiresAt" <= "createdAt" + INTERVAL '90 days')
);
