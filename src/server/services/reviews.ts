import { z } from "zod";

import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/lib/api/errors";
import { getPrisma } from "@/lib/db/prisma";
import { uuidSchema, requiredTextSchema } from "@/lib/validation/common";
import { audit, type Actor } from "@/server/services/audit";
import { notifyAndEmail } from "@/server/services/notifications";

const mentorReviewSchema = z.object({
  submissionId: uuidSchema,
  recommendation: z.enum(["RECOMMEND_APPROVAL", "RECOMMEND_REVISION"]),
  comments: requiredTextSchema(4000, 5),
});

export type MentorReviewInput = z.infer<typeof mentorReviewSchema>;

function assertMentor(actor: Actor): void {
  if (actor.role !== "MENTOR") throw new ForbiddenError("Only the assigned mentor can submit a first-level review.");
}

async function assignedMentorForSubmission(submissionId: string, kind: "task" | "project") {
  const prisma = getPrisma();
  const subject = kind === "task"
    ? await prisma.taskSubmission.findUnique({ where: { id: submissionId }, select: { id: true, studentId: true, task: { select: { programId: true } } } })
    : await prisma.projectSubmission.findUnique({ where: { id: submissionId }, select: { id: true, studentId: true, project: { select: { programId: true } } } });
  if (!subject) throw new NotFoundError("Submission not found.");
  const programId = kind === "task"
    ? (subject as { task: { programId: string } }).task.programId
    : (subject as { project: { programId: string } }).project.programId;
  const application = await prisma.application.findFirst({
    where: { studentId: subject.studentId, programId, status: "APPROVED" },
    select: { id: true, batch: { select: { mentorId: true } } },
  });
  if (!application?.batch?.mentorId) throw new ConflictError("This internship has no assigned mentor yet.");
  return { subject, application, mentorId: application.batch.mentorId };
}

export async function submitMentorReview(actor: Actor, kind: "task" | "project", input: MentorReviewInput) {
  assertMentor(actor);
  const data = mentorReviewSchema.parse(input);
  const { subject, mentorId } = await assignedMentorForSubmission(data.submissionId, kind);
  if (mentorId !== actor.userId) throw new ForbiddenError("You are not assigned to review this submission.");

  const prisma = getPrisma();
  const currentStatus = await (kind === "task"
    ? prisma.taskSubmission.findUnique({ where: { id: data.submissionId }, select: { status: true } })
    : prisma.projectSubmission.findUnique({ where: { id: data.submissionId }, select: { status: true } }));
  if (!currentStatus || !["SUBMITTED", "UNDER_REVIEW"].includes(currentStatus.status)) {
    throw new ConflictError("This submission is no longer awaiting mentor review.");
  }

  const existing = await prisma.submissionReviewRequest.findFirst({
    where: kind === "task"
      ? { taskSubmissionId: data.submissionId, status: { in: ["PENDING_MENTOR", "MENTOR_REVIEWED", "PENDING_SUPER_ADMIN"] } }
      : { projectSubmissionId: data.submissionId, status: { in: ["PENDING_MENTOR", "MENTOR_REVIEWED", "PENDING_SUPER_ADMIN"] } },
  });
  if (existing) throw new ConflictError("A mentor review is already in progress for this submission.");

  const request = await prisma.$transaction(async (tx) => {
    const count = kind === "task"
      ? await tx.submissionReviewRequest.count({ where: { taskSubmissionId: data.submissionId } })
      : await tx.submissionReviewRequest.count({ where: { projectSubmissionId: data.submissionId } });
    const created = await tx.submissionReviewRequest.create({
      data: {
        ...(kind === "task" ? { taskSubmissionId: data.submissionId } : { projectSubmissionId: data.submissionId }),
        version: count + 1,
        status: "PENDING_SUPER_ADMIN",
        mentorId: actor.userId!,
        mentorRecommendation: data.recommendation,
        mentorComments: data.comments,
        mentorReviewedAt: new Date(),
        forwardedAt: new Date(),
      },
    });
    if (kind === "task") await tx.taskSubmission.update({ where: { id: data.submissionId }, data: { status: "UNDER_REVIEW" } });
    else await tx.projectSubmission.update({ where: { id: data.submissionId }, data: { status: "UNDER_REVIEW" } });
    return created;
  });

  const admins = await prisma.user.findMany({ where: { status: "ACTIVE", roles: { some: { role: { key: "SUPER_ADMIN" } } } }, select: { id: true, email: true, name: true } });
  const title = kind === "task" ? "Task mentor review forwarded" : "Project mentor review forwarded";
  for (const admin of admins) {
    await notifyAndEmail({ userId: admin.id, email: admin.email, recipientName: admin.name ?? "Super Admin", type: "SUBMISSION_RECEIVED", title, body: `A mentor recommendation is waiting for your final decision.`, link: "/admin/submissions", templateKey: "submission_received", variables: { itemTitle: `Review request ${request.id}` } });
  }
  await audit(actor, "SUBMISSION_REVIEWED", kind === "task" ? "TaskSubmission" : "ProjectSubmission", data.submissionId, { stage: "MENTOR", recommendation: data.recommendation, reviewRequestId: request.id });
  return request;
}

export async function assertPendingSuperAdminReview(submissionId: string, kind: "task" | "project") {
  const request = await getPrisma().submissionReviewRequest.findFirst({
    where: kind === "task" ? { taskSubmissionId: submissionId, status: "PENDING_SUPER_ADMIN" } : { projectSubmissionId: submissionId, status: "PENDING_SUPER_ADMIN" },
    orderBy: { version: "desc" },
  });
  if (!request) throw new ConflictError("This submission must be forwarded by a mentor before final review.");
  return request;
}

export { mentorReviewSchema };
