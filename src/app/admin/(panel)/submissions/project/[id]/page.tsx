import { notFound } from "next/navigation";
import { Check } from "lucide-react";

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
import { isHardTierEnabled } from "@/server/services/settings";
import { mentorReviewProjectAction, reviewProjectAction } from "@/app/admin/actions";

const HARD_REVIEW_CHECKLIST = [
  "Repository is public and matches the submitted link",
  "Tests run and pass in the repository",
  "Produces a successful production build",
  "Live demo URL loads and matches the submitted link",
  "README documents setup, running and testing",
  "Project scope matches the declared Hard difficulty",
] as const;

export default async function ReviewProject({ params }: { params: Promise<{ id: string }> }) {
  const staff = await requireStaffPage("projects.review");
  const { id } = await params;
  const hardTierEnabled = await isHardTierEnabled();
  if (!uuidSchema.safeParse(id).success) notFound();
  const s = await getPrisma().projectSubmission.findUnique({ where: { id }, include: { project: true, student: { select: { name: true, email: true } }, submissionFiles: { include: { file: { select: { id: true, originalName: true, mimeType: true, sizeBytes: true } } } }, reviewRequests: { orderBy: { version: "desc" }, take: 3, include: { mentor: { select: { name: true, email: true } }, finalReviewer: { select: { name: true, email: true } } } } } });
  if (!s) notFound();
  const open = s.status === "SUBMITTED" || s.status === "UNDER_REVIEW";
  const latestReview = s.reviewRequests[0];
  const mentorCanReview = staff.primaryRole === "MENTOR" && open && latestReview?.status !== "PENDING_SUPER_ADMIN";
  const adminCanReview = staff.isSuperAdmin && latestReview?.status === "PENDING_SUPER_ADMIN";
  const options = [{ value: "APPROVED", label: "Approve: completes the internship" }, { value: "CHANGES_REQUESTED", label: "Request changes" }, { value: "REJECTED", label: "Reject" }];
  return (
    <>
      <PageHeader title={s.project.title} description={`${s.student.name ?? s.student.email}`} actions={<StatusBadge value={s.status} />} />
      <div className="grid gap-6 lg:grid-cols-[1.2fr_1fr]">
        <Card><CardHeader><CardTitle>Submission</CardTitle></CardHeader><CardContent className="space-y-4 text-sm">
          <DefinitionList items={[["Repository", <a key="r" className="break-all text-primary hover:underline" href={s.githubUrl} target="_blank" rel="noopener noreferrer nofollow">{s.githubUrl}</a>], ["Repository check", <StatusBadge key="c" value={s.repoCheckStatus} />], ["Deadline status", s.late ? "Late (10% of project maximum deducted on approval)" : "On time"], ["Current score", s.score === null ? "Not graded" : `${s.score}/${s.project.maxScore}${s.latePenaltyPoints ? ` (−${s.latePenaltyPoints} late penalty)` : ""}`], ["Live URL", s.liveUrl ?? "-"], ["Submitted", formatDateTime(s.submittedAt)]]} />
          {s.repoCheckStatus && !["OK", "PENDING"].includes(s.repoCheckStatus) ? <Alert variant="warning">The automatic check could not confirm this is a public repository ({s.repoCheckStatus.replaceAll("_", " ").toLowerCase()}). Open it before approving.</Alert> : null}
          {s.notes ? <div><p className="text-xs text-muted-foreground">Student notes</p><p className="whitespace-pre-wrap">{s.notes}</p></div> : null}
          {s.submissionFiles.length > 0 ? <div><p className="text-xs text-muted-foreground">Evidence files</p><ul className="mt-1 space-y-1">{s.submissionFiles.map(({ file }) => <li key={file.id}><a className="text-primary hover:underline" href={`/api/files/${file.id}`} target="_blank" rel="noopener noreferrer">{file.originalName}</a> <span className="text-xs text-muted-foreground">({file.mimeType}, {Math.ceil(file.sizeBytes / 1024)} KB)</span></li>)}</ul></div> : null}
        </CardContent></Card>
        <Card className="h-fit"><CardHeader><CardTitle>Verify</CardTitle></CardHeader><CardContent>
          {staff.primaryRole === "MENTOR" && latestReview?.status === "PENDING_SUPER_ADMIN" ? <Alert>Your recommendation has been forwarded. Final approval is performed by the Super Admin.</Alert> : null}
          {staff.isSuperAdmin && latestReview?.status !== "PENDING_SUPER_ADMIN" && open ? <Alert>This submission is waiting for a mentor recommendation.</Alert> : null}
          {!open ? <Alert>Already reviewed.{s.feedback ? ` Feedback: ${s.feedback}` : ""}</Alert> : mentorCanReview ? (
            <ActionForm action={mentorReviewProjectAction}><input type="hidden" name="submissionId" value={s.id} />
              <Alert>Your review is a recommendation. The Super Admin makes the official decision.</Alert>
              <SelectField label="Recommendation" name="recommendation" options={[{ value: "RECOMMEND_APPROVAL", label: "Recommend approval" }, { value: "RECOMMEND_REVISION", label: "Recommend revision" }]} />
              <TextArea label="Mentor review comments" name="comments" rows={6} required hint="Explain the evidence, acceptance criteria and any improvements needed." />
              <SubmitButton>Forward recommendation</SubmitButton></ActionForm>
          ) : adminCanReview ? (
            <ActionForm action={reviewProjectAction}><input type="hidden" name="submissionId" value={s.id} />
              <Alert>Final decision by Super Admin. Mentor recommendation: {latestReview.mentorRecommendation === "RECOMMEND_APPROVAL" ? "approval" : "revision"}.</Alert>
              <SelectField label="Decision" name="decision" options={options} />
              <TextArea label="Feedback for the student" name="feedback" rows={5} required />
              <TextField label={`Project marks before penalty (max ${s.project.maxScore})`} name="score" type="number" min={0} max={s.project.maxScore} step={1} hint={`${s.late ? `Late submission: 10% (${Math.ceil(s.project.maxScore * 0.1)} marks) will be deducted from this project only. ` : "On-time submission: no deadline penalty. "}Certificate eligibility requires an overall score greater than 85% across graded tasks and this project.`} />
              <SubmitButton>Save final decision</SubmitButton></ActionForm>
          ) : <Alert>No review action is available for this submission yet.</Alert>}{hardTierEnabled && s.project.difficulty === "ADVANCED" ? (
           <details className="pt-3"><summary className="cursor-pointer text-xs text-primary/80">Hard-tier reviewer checklist ({HARD_REVIEW_CHECKLIST.length} items)</summary>
             <ul className="mt-2 space-y-1 border-t text-xs text-muted-foreground">
               {HARD_REVIEW_CHECKLIST.map((item) => (
                 <li key={item} className="flex gap-2"><Check className="mt-0.5 size-3 shrink-0 text-muted-foreground" aria-hidden="true" />{item}</li>
               ))}
             </ul>
           </details>
         ) : !hardTierEnabled && s.project.difficulty === "ADVANCED" ? (
           <Alert variant="warning">Hard-tier features are disabled (`hard_tier_enabled` is off).</Alert>
         ) : null}
        </CardContent></Card>
      </div>
    </>
  );
}
