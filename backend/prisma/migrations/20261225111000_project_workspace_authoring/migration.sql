ALTER TABLE "AiWorkspaceProjectTurn" ADD COLUMN "draft" JSONB, ADD COLUMN "draftVersion" TEXT, ADD COLUMN "checkId" TEXT, ADD COLUMN "runRequested" BOOLEAN NOT NULL DEFAULT false;
-- New consent covers the bounded current authored Check projection, not merely text.
UPDATE "AiWorkspaceProjectTurn" SET "rememberContext" = false WHERE "rememberContext" = true;
