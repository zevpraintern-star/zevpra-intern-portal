ALTER TYPE "ApplicationStatus" ADD VALUE IF NOT EXISTS 'EXPIRED';

ALTER TABLE "applications" ADD COLUMN IF NOT EXISTS "expires_at" TIMESTAMPTZ(3);

UPDATE "applications"
SET "expires_at" = "created_at" + INTERVAL '1 month'
WHERE "expires_at" IS NULL;

ALTER TABLE "applications" ALTER COLUMN "expires_at" SET NOT NULL;
CREATE INDEX IF NOT EXISTS "applications_expires_at_idx" ON "applications"("expires_at");
