ALTER TABLE "SecurityConfiguration" ADD COLUMN "sessionCookieNames" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "SecurityConfiguration" ADD CONSTRAINT "SecurityConfiguration_sessionCookieNames_check" CHECK (
  cardinality("sessionCookieNames") <= 16 AND array_position("sessionCookieNames", NULL) IS NULL
);
