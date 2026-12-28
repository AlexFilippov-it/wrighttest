CREATE TABLE "PrivateExecutionConfiguration" (
 "projectId" TEXT NOT NULL, "environmentId" TEXT NOT NULL, "enabled" BOOLEAN NOT NULL DEFAULT false,
 "origins" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[], "connectionIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
 "allowSavedAuthentication" BOOLEAN NOT NULL DEFAULT false, "expiresAt" TIMESTAMP(3),
 "revision" INTEGER NOT NULL DEFAULT 1, "updatedById" TEXT NOT NULL, "updatedAt" TIMESTAMP(3) NOT NULL,
 CONSTRAINT "PrivateExecutionConfiguration_pkey" PRIMARY KEY ("projectId","environmentId"),
 CONSTRAINT "PrivateExecutionConfiguration_environment_fkey" FOREIGN KEY ("projectId","environmentId") REFERENCES "Environment"("projectId","id") ON DELETE CASCADE ON UPDATE RESTRICT
);
CREATE UNIQUE INDEX "DatabaseConnection_projectId_id_key" ON "DatabaseConnection"("projectId","id");
CREATE TABLE "EnvironmentDatabaseBinding" (
 "projectId" TEXT NOT NULL, "environmentId" TEXT NOT NULL, "logicalName" TEXT NOT NULL, "connectionId" TEXT NOT NULL,
 "updatedAt" TIMESTAMP(3) NOT NULL,
 CONSTRAINT "EnvironmentDatabaseBinding_pkey" PRIMARY KEY ("projectId","environmentId","logicalName"),
 CONSTRAINT "EnvironmentDatabaseBinding_environment_fkey" FOREIGN KEY ("projectId","environmentId") REFERENCES "Environment"("projectId","id") ON DELETE CASCADE ON UPDATE RESTRICT,
 CONSTRAINT "EnvironmentDatabaseBinding_connection_fkey" FOREIGN KEY ("projectId","connectionId") REFERENCES "DatabaseConnection"("projectId","id") ON DELETE CASCADE ON UPDATE RESTRICT
);
CREATE INDEX "EnvironmentDatabaseBinding_connectionId_idx" ON "EnvironmentDatabaseBinding"("connectionId");
