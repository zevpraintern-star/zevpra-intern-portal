import { notFound } from "next/navigation";

import { ActionForm, SubmitButton } from "@/components/forms/action-form";
import { SelectField, TextArea, TextField } from "@/components/forms/fields";
import { DefinitionList, PageHeader } from "@/components/dashboard/primitives";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { Alert } from "@/components/ui/alert";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requireStaffPage } from "@/lib/auth/guards";
import { getPrisma } from "@/lib/db/prisma";
import { uuidSchema } from "@/lib/validation/common";
import { formatDateTime } from "@/lib/utils/format";
import { mentorReviewTaskAction, reviewTaskAction } from "@/app/admin/actions";

export default async function ReviewTask({ params }: { params: Promise<{ id: string }> }) {
  const staff = await requireStaffPage("tasks.review");
  const { id } = await params;
  if (!uuidSchema.safeParse(id).success) notFound();
  const s = await getPrisma().taskSubmission.findUnique({ where: { id }, include: { task: true, student: { select: { name: true, email: true } }, submissionFiles: { include: { file: { select: { id: true, originalName: true, mimeType: true, sizeBytes: true } } } }, reviewRequests: { orderBy: { version: "desc" }, take: 3, include: { mentor: { select: { name: true, email: true } }, finalReviewer: { select: { name: true, email: true } } } } } });
  if (!s) notFound();
  const open = s.status === "SUBMITTED" || s.status === "UNDER_REVIEW";
  const latestReview = s.reviewRequests[0];
  const mentorCanReview = staff.primaryRole === "MENTOR" && open && latestReview?.status !== "PENDING_SUPER_ADMIN";
  const adminCanReview = staff.isSuperAdmin && latestReview?.status === "PENDING_SUPER_ADMIN";
  return (
    <>
      <PageHeader title={s.task.title} description={`${s.student.name ?? s.student.email} · attempt ${s.attemptNumber} of ${s.task.maxAttempts}`} actions={<StatusBadge value={s.status} />} />
      <div className="grid gap-6 lg:grid-cols-[1.2fr_1fr]">
        <Card><CardHeader><CardTitle>Submission</CardTitle></CardHeader><CardContent className="space-y-4 text-sm">
          <DefinitionList items={[["Submitted", formatDateTime(s.submittedAt)], ["Deadline status", s.late ? "Late (10% of task maximum deducted on approval)" : "On time"], ["Current score", s.pointsAwarded === null ? "Not graded" : `${s.pointsAwarded}/${s.task.points}${s.latePenaltyPoints ? ` (−${s.latePenaltyPoints} late penalty)` : ""}`], ["GitHub", s.githubUrl ? <a className="break-all text-primary hover:underline" href={s.githubUrl} target="_blank" rel="noopener noreferrer nofollow">{s.githubUrl}</a> : "-"], ["Live URL", s.liveUrl ?? "-"], ["Hours spent", s.hoursSpent ?? "-"]]} />
          {s.explanation ? <div><p className="text-xs text-muted-foreground">Explanation</p><p className="whitespace-pre-wrap">{s.explanation}</p></div> : null}
          {s.textAnswer ? <div><p className="text-xs text-muted-foreground">Answer</p><p className="whitespace-pre-wrap">{s.textAnswer}</p></div> : null}
          {s.submissionFiles.length > 0 ? <div><p className="text-xs text-muted-foreground">Evidence files</p><ul className="mt-1 space-y-1">{s.submissionFiles.map(({ file }) => <li key={file.id}><a className="text-primary hover:underline" href={`/api/files/${file.id}`} target="_blank" rel="noopener noreferrer">{file.originalName}</a> <span className="text-xs text-muted-foreground">({file.mimeType}, {Math.ceil(file.sizeBytes / 1024)} KB)</span></li>)}</ul></div> : null}
          <details className="rounded-lg bg-muted p-3"><summary className="cursor-pointer">Task instructions</summary><p className="mt-2 whitespace-pre-wrap">{s.task.description}{s.task.instructions ? `\n\n${s.task.instructions}` : ""}</p></details>
        </CardContent></Card>
        <Card className="h-fit"><CardHeader><CardTitle>Review</CardTitle></CardHeader><CardContent>
          {staff.primaryRole === "MENTOR" && latestReview?.status === "PENDING_SUPER_ADMIN" ? <Alert>Your recommendation has been forwarded. Final approval is performed by the Super Admin.</Alert> : null}
          {staff.isSuperAdmin && latestReview?.status !== "PENDING_SUPER_ADMIN" && open ? <Alert>This submission is waiting for a mentor recommendation.</Alert> : null}
          {!open ? <Alert>Already reviewed.{s.feedback ? ` Feedback: ${s.feedback}` : ""}</Alert> : mentorCanReview ? (
            <ActionForm action={mentorReviewTaskAction}><input type="hidden" name="submissionId" value={s.id} />
              <Alert>Your review is a recommendation. The Super Admin makes the official decision.</Alert>
              <SelectField label="Recommendation" name="recommendation" options={[{ value: "RECOMMEND_APPROVAL", label: "Recommend approval" }, { value: "RECOMMEND_REVISION", label: "Recommend revision" }]} />
              <TextArea label="Mentor review comments" name="comments" rows={6} required hint="Explain the evidence, acceptance criteria and any improvements needed." />
              <SubmitButton>Forward recommendation</SubmitButton>
            </ActionForm>
          ) : adminCanReview ? (
            <ActionForm action={reviewTaskAction}><input type="hidden" name="submissionId" value={s.id} />
              <Alert>Final decision by Super Admin. Mentor recommendation: {latestReview.mentorRecommendation === "RECOMMEND_APPROVAL" ? "approval" : "revision"}.</Alert>
              <SelectField label="Decision" name="decision" options={[{ value: "APPROVED", label: "Approve" }, { value: "CHANGES_REQUESTED", label: "Request changes" }, { value: "REJECTED", label: "Reject" }]} />
              <TextArea label="Feedback for the student" name="feedback" rows={5} required hint="Shared with the student by email and in the portal." />
              <TextField label={`Task marks before penalty (max ${s.task.points})`} name="pointsAwarded" type="number" min={0} max={s.task.points} step={1} hint={s.late ? `Late submission: 10% (${Math.ceil(s.task.points * 0.1)} marks) will be deducted from this task only.` : "On-time submission: no deadline penalty."} />
              <SubmitButton>Save final decision</SubmitButton></ActionForm>
          ) : <Alert>No review action is available for this submission yet.</Alert>}
        </CardContent></Card>
      </div>
    </>
  );
}
