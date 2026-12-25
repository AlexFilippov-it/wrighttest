CREATE TABLE "SharedBlock" (
  "id" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "steps" JSONB NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SharedBlock_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SharedBlockVersion" (
  "id" TEXT NOT NULL,
  "sharedBlockId" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "steps" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SharedBlockVersion_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "TestRun" ADD COLUMN "stepsSnapshot" JSONB;
CREATE UNIQUE INDEX "SharedBlock_projectId_name_key" ON "SharedBlock"("projectId", "name");
CREATE INDEX "SharedBlock_projectId_updatedAt_idx" ON "SharedBlock"("projectId", "updatedAt");
CREATE UNIQUE INDEX "SharedBlockVersion_sharedBlockId_version_key" ON "SharedBlockVersion"("sharedBlockId", "version");
CREATE INDEX "SharedBlockVersion_sharedBlockId_createdAt_idx" ON "SharedBlockVersion"("sharedBlockId", "createdAt");
ALTER TABLE "SharedBlock" ADD CONSTRAINT "SharedBlock_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SharedBlockVersion" ADD CONSTRAINT "SharedBlockVersion_sharedBlockId_fkey" FOREIGN KEY ("sharedBlockId") REFERENCES "SharedBlock"("id") ON DELETE CASCADE ON UPDATE CASCADE;
