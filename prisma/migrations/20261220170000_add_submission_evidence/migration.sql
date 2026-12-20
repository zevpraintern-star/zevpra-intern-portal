CREATE TABLE "submission_files" (
  "id" UUID NOT NULL,
  "file_id" UUID NOT NULL,
  "task_submission_id" UUID,
  "project_submission_id" UUID,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "submission_files_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "submission_files_file_id_key" UNIQUE ("file_id"),
  CONSTRAINT "submission_files_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "file_assets"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "submission_files_task_submission_id_fkey" FOREIGN KEY ("task_submission_id") REFERENCES "task_submissions"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "submission_files_project_submission_id_fkey" FOREIGN KEY ("project_submission_id") REFERENCES "project_submissions"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "submission_files_task_submission_id_idx" ON "submission_files"("task_submission_id");
CREATE INDEX "submission_files_project_submission_id_idx" ON "submission_files"("project_submission_id");
