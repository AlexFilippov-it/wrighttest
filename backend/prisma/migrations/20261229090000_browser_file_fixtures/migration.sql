CREATE TABLE "BrowserFileFixture" (
 "id" TEXT PRIMARY KEY,
 "projectId" TEXT NOT NULL,
 "environmentId" TEXT NOT NULL,
 "name" TEXT NOT NULL CHECK (char_length("name") BETWEEN 1 AND 100),
 "mediaType" TEXT NOT NULL CHECK ("mediaType" IN ('text/plain','text/csv','application/json')),
 "sizeBytes" INTEGER NOT NULL CHECK ("sizeBytes" BETWEEN 1 AND 262144),
 "sha256" TEXT NOT NULL CHECK ("sha256" ~ '^[0-9a-f]{64}$'),
 "content" BYTEA,
 "createdById" TEXT NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "expiresAt" TIMESTAMP(3) NOT NULL,
 "revokedAt" TIMESTAMP(3),
 "revokedById" TEXT,
 CHECK ("content" IS NULL OR octet_length("content") = "sizeBytes"),
 CHECK ("revokedAt" IS NULL OR "content" IS NULL),
 CONSTRAINT "BrowserFileFixture_environment_fkey" FOREIGN KEY ("projectId","environmentId") REFERENCES "Environment"("projectId","id") ON DELETE CASCADE ON UPDATE RESTRICT
);
CREATE INDEX "BrowserFileFixture_projectId_environmentId_expiresAt_idx" ON "BrowserFileFixture"("projectId","environmentId","expiresAt");
CREATE INDEX "BrowserFileFixture_expiresAt_idx" ON "BrowserFileFixture"("expiresAt");
