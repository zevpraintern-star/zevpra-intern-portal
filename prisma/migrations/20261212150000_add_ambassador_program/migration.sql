CREATE TYPE "AmbassadorApplicationStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'COMPLETED');

CREATE TABLE "ambassador_applications" (
  "id" UUID NOT NULL,
  "student_id" UUID NOT NULL,
  "status" "AmbassadorApplicationStatus" NOT NULL DEFAULT 'PENDING',
  "motivation" TEXT,
  "terms_version" VARCHAR(30) NOT NULL DEFAULT '2026-12',
  "terms_accepted_at" TIMESTAMPTZ(3) NOT NULL,
  "applied_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "reviewed_by_id" UUID,
  "reviewed_at" TIMESTAMPTZ(3),
  "rejection_reason" VARCHAR(1000),
  "start_date" TIMESTAMPTZ(3),
  "end_date" TIMESTAMPTZ(3),
  "completed_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "ambassador_applications_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ambassador_applications_student_id_key" UNIQUE ("student_id"),
  CONSTRAINT "ambassador_applications_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ambassador_applications_reviewed_by_id_fkey" FOREIGN KEY ("reviewed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "ambassador_applications_status_applied_at_idx" ON "ambassador_applications"("status", "applied_at");

CREATE TABLE "ambassador_certificates" (
  "id" UUID NOT NULL,
  "certificate_id" VARCHAR(40) NOT NULL,
  "application_id" UUID NOT NULL,
  "student_id" UUID NOT NULL,
  "program_months" INTEGER NOT NULL DEFAULT 2,
  "start_date" TIMESTAMPTZ(3) NOT NULL,
  "end_date" TIMESTAMPTZ(3) NOT NULL,
  "issue_date" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ambassador_certificates_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ambassador_certificates_certificate_id_key" UNIQUE ("certificate_id"),
  CONSTRAINT "ambassador_certificates_application_id_key" UNIQUE ("application_id"),
  CONSTRAINT "ambassador_certificates_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "ambassador_applications"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ambassador_certificates_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "ambassador_certificates_student_id_issue_date_idx" ON "ambassador_certificates"("student_id", "issue_date");
