CREATE TYPE "ReviewRequestStatus" AS ENUM ('PENDING_MENTOR', 'MENTOR_REVIEWED', 'PENDING_SUPER_ADMIN', 'APPROVED', 'REJECTED', 'REVISION_REQUESTED');
CREATE TYPE "MentorRecommendation" AS ENUM ('RECOMMEND_APPROVAL', 'RECOMMEND_REVISION');

CREATE TABLE "submission_review_requests" (
  "id" UUID NOT NULL,
  "task_submission_id" UUID,
  "project_submission_id" UUID,
  "version" INTEGER NOT NULL DEFAULT 1,
  "status" "ReviewRequestStatus" NOT NULL DEFAULT 'PENDING_MENTOR',
  "mentor_id" UUID NOT NULL,
  "mentor_recommendation" "MentorRecommendation",
  "mentor_comments" TEXT,
  "mentor_reviewed_at" TIMESTAMPTZ(3),
  "forwarded_at" TIMESTAMPTZ(3),
  "final_reviewer_id" UUID,
  "final_feedback" TEXT,
  "final_score" INTEGER,
  "final_decided_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "submission_review_requests_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "submission_review_requests_task_submission_id_version_key" UNIQUE ("task_submission_id", "version"),
  CONSTRAINT "submission_review_requests_project_submission_id_version_key" UNIQUE ("project_submission_id", "version"),
  CONSTRAINT "submission_review_requests_task_submission_id_fkey" FOREIGN KEY ("task_submission_id") REFERENCES "task_submissions"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "submission_review_requests_project_submission_id_fkey" FOREIGN KEY ("project_submission_id") REFERENCES "project_submissions"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "submission_review_requests_mentor_id_fkey" FOREIGN KEY ("mentor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "submission_review_requests_final_reviewer_id_fkey" FOREIGN KEY ("final_reviewer_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "submission_review_requests_status_created_at_idx" ON "submission_review_requests"("status", "created_at");
CREATE INDEX "submission_review_requests_mentor_id_status_idx" ON "submission_review_requests"("mentor_id", "status");
CREATE INDEX "submission_review_requests_final_reviewer_id_final_decided_at_idx" ON "submission_review_requests"("final_reviewer_id", "final_decided_at");
