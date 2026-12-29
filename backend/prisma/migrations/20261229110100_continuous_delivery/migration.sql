ALTER TABLE "NotificationChannel" ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 1,
 ADD COLUMN "encryptedConfig" TEXT, ADD COLUMN "egressApprovedAt" TIMESTAMP(3), ADD COLUMN "revokedAt" TIMESTAMP(3);
CREATE TABLE "NotificationDelivery" (
 "id" TEXT PRIMARY KEY, "projectId" TEXT NOT NULL, "channelId" TEXT NOT NULL, "channelVersion" INTEGER NOT NULL,
 "eventId" TEXT NOT NULL, "kind" TEXT NOT NULL, "payload" JSONB NOT NULL,
 "status" TEXT NOT NULL DEFAULT 'PENDING' CHECK ("status" IN ('PENDING','SENDING','DELIVERED','FAILED','UNKNOWN','RETRY','SUPPRESSED')),
 "code" TEXT, "attempts" INTEGER NOT NULL DEFAULT 0, "nextAttemptAt" TIMESTAMP(3), "claimToken" TEXT, "claimedAt" TIMESTAMP(3),
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
 CONSTRAINT "NotificationDelivery_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "NotificationDelivery_event_destination_key" ON "NotificationDelivery"("projectId","eventId","channelId","channelVersion");
CREATE INDEX "NotificationDelivery_projectId_createdAt_id_idx" ON "NotificationDelivery"("projectId","createdAt","id");
CREATE INDEX "NotificationDelivery_status_nextAttemptAt_idx" ON "NotificationDelivery"("status","nextAttemptAt");
CREATE TABLE "IssueConnector" (
 "id" TEXT PRIMARY KEY, "projectId" TEXT NOT NULL, "provider" TEXT NOT NULL CHECK ("provider" IN ('jira','linear')), "name" TEXT NOT NULL,
 "config" JSONB NOT NULL, "encryptedConfig" TEXT NOT NULL, "revision" INTEGER NOT NULL DEFAULT 1,
 "egressApprovedAt" TIMESTAMP(3), "revokedAt" TIMESTAMP(3), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
 CONSTRAINT "IssueConnector_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "IssueConnector_projectId_createdAt_idx" ON "IssueConnector"("projectId","createdAt");
CREATE TABLE "ExternalIssuePreview" (
 "id" TEXT PRIMARY KEY, "projectId" TEXT NOT NULL, "actorId" TEXT NOT NULL, "connectorId" TEXT NOT NULL, "connectorRevision" INTEGER NOT NULL,
 "subjectType" TEXT NOT NULL, "subjectId" TEXT NOT NULL, "episode" INTEGER NOT NULL, "subjectRevision" INTEGER NOT NULL,
 "payload" JSONB NOT NULL, "digest" TEXT NOT NULL, "expiresAt" TIMESTAMP(3) NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "ExternalIssuePreview_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "ExternalIssuePreview_expiresAt_idx" ON "ExternalIssuePreview"("expiresAt");
CREATE INDEX "ExternalIssuePreview_projectId_subjectType_subjectId_idx" ON "ExternalIssuePreview"("projectId","subjectType","subjectId");
CREATE TABLE "ExternalIssueLink" (
 "id" TEXT PRIMARY KEY, "projectId" TEXT NOT NULL, "connectorId" TEXT NOT NULL, "connectorRevision" INTEGER NOT NULL,
 "subjectType" TEXT NOT NULL, "subjectId" TEXT NOT NULL, "episode" INTEGER NOT NULL, "previewId" TEXT, "correlationId" TEXT NOT NULL,
 "payloadDigest" TEXT, "status" TEXT NOT NULL CHECK ("status" IN ('CREATING','CREATED','LINKED','FAILED','RATE_LIMITED','UNKNOWN')),
 "code" TEXT, "externalId" TEXT, "externalKey" TEXT, "externalUrl" TEXT, "retryAfterAt" TIMESTAMP(3), "history" JSONB NOT NULL DEFAULT '[]'::jsonb, "actorId" TEXT NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
 CONSTRAINT "ExternalIssueLink_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ExternalIssueLink_subject_destination_key" ON "ExternalIssueLink"("projectId","connectorId","subjectType","subjectId","episode");
CREATE INDEX "ExternalIssueLink_projectId_subjectType_subjectId_episode_idx" ON "ExternalIssueLink"("projectId","subjectType","subjectId","episode");
CREATE INDEX "ExternalIssueLink_status_updatedAt_idx" ON "ExternalIssueLink"("status","updatedAt");
