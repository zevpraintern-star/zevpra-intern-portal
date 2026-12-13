ALTER TYPE "AmbassadorApplicationStatus" ADD VALUE IF NOT EXISTS 'SUSPENDED';
ALTER TABLE "ambassador_applications" ADD COLUMN "referral_code" VARCHAR(40);
CREATE UNIQUE INDEX "ambassador_applications_referral_code_key" ON "ambassador_applications"("referral_code");
CREATE TABLE "ambassador_referrals" (
  "id" UUID NOT NULL,
  "ambassador_id" UUID NOT NULL,
  "referred_id" UUID NOT NULL,
  "referral_code" VARCHAR(40) NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ambassador_referrals_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ambassador_referrals_referred_id_key" UNIQUE ("referred_id"),
  CONSTRAINT "ambassador_referrals_ambassador_id_fkey" FOREIGN KEY ("ambassador_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ambassador_referrals_referred_id_fkey" FOREIGN KEY ("referred_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "ambassador_referrals_ambassador_id_created_at_idx" ON "ambassador_referrals"("ambassador_id", "created_at");
CREATE INDEX "ambassador_referrals_referral_code_idx" ON "ambassador_referrals"("referral_code");
