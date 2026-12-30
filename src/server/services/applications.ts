import { z } from "zod";
import { revalidatePath } from "next/cache";

import type { Prisma } from "@/generated/prisma/client";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/lib/api/errors";
import { getPrisma } from "@/lib/db/prisma";
import { plainTextSchema, requiredTextSchema, uuidSchema } from "@/lib/validation/common";
import { audit, type Actor } from "@/server/services/audit";
import { notifyAndEmail } from "@/server/services/notifications";
import { taskScope } from "@/server/services/progress";
import { deadlineAfterDays, taskDeadlineDays } from "@/lib/difficulty";
import { enqueueJob } from "@/server/jobs/queue";
import { getBranding } from "@/lib/config/branding";
import { formatDateTime } from "@/lib/utils/format";

export const applySchema = z.object({
  programId: uuidSchema,
  motivation: plainTextSchema(1000).optional(),
});

export const reviewApplicationSchema = z
  .object({
    applicationId: uuidSchema,
    decision: z.enum(["APPROVED", "REJECTED"]),
    reason: requiredTextSchema(1000, 5).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.decision === "REJECTED" && !value.reason) {
      ctx.addIssue({ code: "custom", path: ["reason"], message: "A reason is required and is shared with the student." });
    }
  });

function oneMonthFrom(date: Date): Date {
  const result = new Date(date);
  result.setMonth(result.getMonth() + 1);
  return result;
}

const retryableApplicationStatuses = new Set(["EXPIRED", "REJECTED", "WITHDRAWN"]);

/** Published programs a student can still apply to. */
export async function listOpenPrograms(studentId: string) {
  const now = new Date();
  const [profile, mine, issuedCertificateCount] = await Promise.all([
    getPrisma().studentProfile.findUnique({ where: { userId: studentId }, select: { preferredDomainId: true } }),
    getPrisma().application.findMany({ where: { studentId }, orderBy: { createdAt: "desc" }, select: { programId: true, status: true, completionStatus: true } }),
    getPrisma().certificate.count({ where: { studentId, status: "GENERATED" } }),
  ]);
  const programs = profile?.preferredDomainId
    ? await getPrisma().internshipProgram.findMany({
        where: {
          status: "PUBLISHED",
          domainId: profile.preferredDomainId,
          OR: [{ endDate: null }, { endDate: { gte: now } }],
        },
        orderBy: [{ isFeatured: "desc" }, { title: "asc" }],
        select: {
          id: true, slug: true, title: true, summary: true, durationLabel: true, difficulty: true, skills: true,
          domain: { select: { name: true } },
        },
      })
    : [];
  const latest = mine[0];
  const retryableProgramId = latest && retryableApplicationStatuses.has(latest.status) ? latest.programId : null;
  const status = new Map(mine.map((a) => [a.programId, retryableApplicationStatuses.has(a.status) && a.programId === retryableProgramId ? null : a.status]));
  const canStartAnother = mine.length === 0 || (
    issuedCertificateCount > 0 && latest?.status === "APPROVED" && latest.completionStatus === "COMPLETED"
  );
  return {
    programs: programs.map((p) => ({
      ...p,
      applicationStatus: status.get(p.id) ?? null,
      canApply: canStartAnother || p.id === retryableProgramId,
    })),
    hasPreferredDomain: Boolean(profile?.preferredDomainId),
    canStartAnother,
    hasIssuedCertificate: issuedCertificateCount > 0,
  };
}

export async function applyToProgram(studentId: string, input: z.infer<typeof applySchema>, actor: Actor) {
  const data = applySchema.parse(input);
  const prisma = getPrisma();
  const program = await prisma.internshipProgram.findFirst({
    where: { id: data.programId, status: "PUBLISHED" },
    select: { id: true, title: true, domainId: true, endDate: true },
  });
  if (!program) throw new NotFoundError("This internship is not open for applications.");
  if (program.endDate && program.endDate.getTime() < Date.now()) throw new ValidationError("Applications for this internship have closed.");

  // Serialize application creation per student. Without this lock, two
  // simultaneous requests can both observe no previous application and create
  // two internships before either transaction commits.
  let application;
  try {
    application = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`internship-application:${studentId}`}))`;

      const existing = await tx.application.findUnique({ where: { studentId_programId: { studentId, programId: program.id } }, select: { id: true, status: true } });
      if (existing && !retryableApplicationStatuses.has(existing.status)) {
        throw new ConflictError("You have already applied to this internship.");
      }

      // Internships must be completed in sequence. A generated certificate is
      // the proof that the previous internship was completed and released.
      // Retrying the same expired attempt remains allowed.
      const previousApplication = await tx.application.findFirst({
        where: { studentId },
        orderBy: { createdAt: "desc" },
        select: { id: true, status: true, completionStatus: true },
      });
      if (existing && retryableApplicationStatuses.has(existing.status) && previousApplication?.id !== existing.id) {
        throw new ForbiddenError("Only the most recent closed internship can be reapplied for.");
      }
      if (previousApplication && !existing) {
        const issuedCertificate = await tx.certificate.findFirst({
          where: { studentId, status: "GENERATED" },
          select: { id: true },
        });
        const canStartAnother = issuedCertificate && previousApplication.status === "APPROVED" && previousApplication.completionStatus === "COMPLETED";
        if (!canStartAnother) {
          throw new ForbiddenError("Complete your current internship and receive its completion certificate before applying to another internship.");
        }
      }

      if (existing && retryableApplicationStatuses.has(existing.status)) {
        // A closed/rejected/withdrawn attempt is reset so a fresh application
        // receives fresh review state, task assignments and deadlines.
        await tx.projectSubmission.deleteMany({ where: { studentId, project: { programId: program.id } } });
        await tx.taskSubmission.deleteMany({ where: { studentId, task: { programId: program.id } } });
        await tx.taskAssignment.deleteMany({ where: { studentId, task: { programId: program.id } } });
        return tx.application.update({
          where: { id: existing.id },
          data: {
            status: "PENDING", domainId: program.domainId, motivation: data.motivation ?? null,
            reviewNote: null, rejectionReason: null, reviewedById: null, reviewedAt: null,
            expiresAt: oneMonthFrom(new Date()), startedAt: null, completedAt: null,
            completionStatus: "NOT_STARTED", progressPercent: 0, certificateEligibleAt: null,
            selectedProjectId: null, selectedProjectDueAt: null,
          },
        });
      }

      return tx.application.create({
        data: { studentId, programId: program.id, domainId: program.domainId, motivation: data.motivation, expiresAt: oneMonthFrom(new Date()) },
      });
    });
  } catch (error) {
    if ((error as { code?: string }).code === "P2002") throw new ConflictError("You have already applied to this internship.");
    throw error;
  }

  const student = await prisma.user.findUniqueOrThrow({ where: { id: studentId }, select: { email: true, name: true } });
  await audit(actor, "APPLICATION_SUBMITTED", "Application", application.id, { programId: program.id });
  await notifyAndEmail({
    userId: studentId, email: student.email, recipientName: student.name ?? "Student",
    type: "APPLICATION_SUBMITTED", title: "Application received",
    body: `We received your application for ${program.title}.`, link: "/student/internship",
    templateKey: "application_received", variables: { programTitle: program.title },
  });

  // Always create application in PENDING status - admin approval required
  // Do NOT auto-approve regardless of settings

  return application;
}

export async function withdrawApplication(studentId: string, applicationId: string): Promise<void> {
  const result = await getPrisma().application.updateMany({
    where: { id: applicationId, studentId, status: "PENDING" },
    data: { status: "WITHDRAWN" },
  });
  if (result.count === 0) throw new NotFoundError("This application cannot be withdrawn.");
}

/**
 * Approve or reject. The status-guarded updateMany makes this safe against double
 * clicks and concurrent admins: only one caller can move PENDING to a decision.
 */
export async function decideApplication(
  actor: Actor,
  input: z.infer<typeof reviewApplicationSchema>,
): Promise<void> {
  const data = reviewApplicationSchema.parse(input);
  const prisma = getPrisma();
  const now = new Date();

  const existingApplication = await prisma.application.findUnique({ where: { id: data.applicationId }, select: { status: true, expiresAt: true } });
  if (!existingApplication) throw new NotFoundError("Application not found.");
  if (data.decision === "APPROVED" && existingApplication.expiresAt <= now) {
    await prisma.application.updateMany({ where: { id: data.applicationId, status: "PENDING" }, data: { status: "EXPIRED" } });
    throw new ConflictError("This application expired one month after registration. Ask the student to apply again.");
  }

  const outcome = await prisma.$transaction(async (tx) => {
    const claimed = await tx.application.updateMany({
      where: { id: data.applicationId, status: "PENDING" },
      data: {
        status: data.decision,
        reviewedById: actor.userId ?? null,
        reviewedAt: now,
        rejectionReason: data.decision === "REJECTED" ? data.reason : null,
        ...(data.decision === "APPROVED" ? { startedAt: now, completionStatus: "IN_PROGRESS" as const } : {}),
      },
    });
    if (claimed.count === 0) throw new ConflictError("This application was already reviewed.");

    const application = await tx.application.findUniqueOrThrow({
      where: { id: data.applicationId },
      select: {
        id: true, studentId: true, programId: true, domainId: true,
        expiresAt: true,
        program: { select: { title: true } },
        student: { select: { email: true, name: true } },
      },
    });

    let assigned = 0;
    if (data.decision === "APPROVED") {
      assigned = await assignPublishedTasks(tx, application);
      await enqueueJob("EMAIL", {
        to: application.student.email,
        templateKey: "internship_deadline_warning",
        userId: application.studentId,
        applicationId: application.id,
        variables: {
          recipientName: application.student.name ?? "Student",
          programTitle: application.program.title,
          deadline: formatDateTime(application.expiresAt),
          actionUrl: `${getBranding().appUrl}/student/internship`,
        },
      }, {
        dedupeKey: `internship-deadline-warning:${application.id}`,
        runAt: new Date(application.expiresAt.getTime() - 24 * 60 * 60 * 1000),
        priority: 1,
      }, tx);
    }
    return { application, assigned };
  });

  const { application } = outcome;
  revalidatePath("/student", "layout");
  revalidatePath("/admin", "layout");
  await audit(actor, data.decision === "APPROVED" ? "APPLICATION_APPROVED" : "APPLICATION_REJECTED", "Application", application.id, {
    tasksAssigned: outcome.assigned,
    reason: data.reason,
  });
  const approved = data.decision === "APPROVED";
  await notifyAndEmail({
    userId: application.studentId, email: application.student.email, recipientName: application.student.name ?? "Student",
    type: approved ? "APPLICATION_APPROVED" : "APPLICATION_REJECTED",
    title: approved ? "Your application was approved" : "Update on your application",
    body: approved
      ? `You're in! Your tasks for ${application.program.title} are ready.`
      : `Your application for ${application.program.title} was not approved. ${data.reason ?? ""}`.trim(),
    link: "/student/internship",
    templateKey: approved ? "application_approved" : "application_rejected",
    variables: { programTitle: application.program.title, reason: data.reason ?? "" },
  });
}

/** Creates a TaskAssignment for every published task the student does not have yet. */
export async function assignPublishedTasks(
  db: Prisma.TransactionClient | ReturnType<typeof getPrisma>,
  application: { studentId: string; programId: string; domainId: string },
): Promise<number> {
  const tasks = await db.task.findMany({ where: taskScope(application), select: { id: true, deadline: true, difficulty: true } });
  if (tasks.length === 0) return 0;
  const assignedAt = new Date();
  const assignments = tasks.map((task) => ({
    taskId: task.id,
    studentId: application.studentId,
    dueAt: task.deadline ?? deadlineAfterDays(taskDeadlineDays(task.difficulty), assignedAt),
  }));
  const created = await db.taskAssignment.createMany({
    data: assignments,
    skipDuplicates: true,
  });
  for (const assignment of assignments) {
    if (assignment.dueAt.getTime() <= Date.now()) continue;
    await enqueueJob("NOTIFICATION", { kind: "TASK_DEADLINE_REMINDER", taskId: assignment.taskId, studentId: assignment.studentId }, {
      dedupeKey: `deadline-task:${assignment.taskId}:${assignment.studentId}`,
      runAt: new Date(Math.max(Date.now(), assignment.dueAt.getTime() - 5 * 60 * 60_000)),
    }, db);
  }
  return created.count;
}

/** When a task is published later, hand it to every already-approved student. */
export async function assignTaskToEnrolled(taskId: string): Promise<number> {
  const prisma = getPrisma();
  const task = await prisma.task.findUnique({ where: { id: taskId }, select: { id: true, programId: true, domainId: true, deadline: true, difficulty: true, status: true, title: true } });
  if (!task || task.status !== "PUBLISHED") return 0;
  const apps = await prisma.application.findMany({
    where: { programId: task.programId, status: "APPROVED", completionStatus: { not: "COMPLETED" }, ...(task.domainId ? { domainId: task.domainId } : {}) },
    select: { studentId: true, student: { select: { email: true, name: true } } },
  });
  if (apps.length === 0) return 0;
  const assignedAt = new Date();
  const assignments = apps.map((a) => ({ taskId: task.id, studentId: a.studentId, dueAt: task.deadline ?? deadlineAfterDays(taskDeadlineDays(task.difficulty), assignedAt) }));
  const created = await prisma.taskAssignment.createMany({
    data: assignments,
    skipDuplicates: true,
  });
  if (created.count > 0) {
    revalidatePath("/student", "layout");
    for (const assignment of assignments) {
      if (assignment.dueAt.getTime() <= Date.now()) continue;
      await enqueueJob("NOTIFICATION", { kind: "TASK_DEADLINE_REMINDER", taskId: assignment.taskId, studentId: assignment.studentId }, {
        dedupeKey: `deadline-task:${assignment.taskId}:${assignment.studentId}`,
        runAt: new Date(Math.max(Date.now(), assignment.dueAt.getTime() - 5 * 60 * 60_000)),
      });
    }
    for (const a of apps) {
      await notifyAndEmail({
        userId: a.studentId, email: a.student.email, recipientName: a.student.name ?? "Student",
        type: "TASK_ASSIGNED", title: "New task assigned", body: `A new task was added: ${task.title}.`, link: "/student/tasks",
        templateKey: "task_assigned", variables: { taskTitle: task.title, dueDate: task.deadline ? task.deadline.toDateString() : "No deadline" },
      }).catch(() => undefined);
    }
  }
  return created.count;
}

/** The student's own application; anything else is indistinguishable from "does not exist". */
export async function getOwnApplication(studentId: string, applicationId: string) {
  const prisma = getPrisma();
  const application = await prisma.application.findFirst({
    where: { id: applicationId, studentId },
    include: { program: true, domain: { select: { name: true } } },
  });
  if (!application) throw new NotFoundError("Application not found.");
  if (application.status === "APPROVED" && application.completionStatus !== "COMPLETED" && application.expiresAt <= new Date()) {
    await prisma.application.updateMany({ where: { id: application.id, status: "APPROVED" }, data: { status: "EXPIRED", completionStatus: "DROPPED" } });
    return { ...application, status: "EXPIRED" as const, completionStatus: "DROPPED" as const };
  }
  return application;
}

/** Closes unfinished approved internships whose one-month registration window ended. */
export async function expireOverdueApplications(): Promise<number> {
  const result = await getPrisma().application.updateMany({
    where: { status: "APPROVED", completionStatus: { not: "COMPLETED" }, expiresAt: { lte: new Date() } },
    data: { status: "EXPIRED", completionStatus: "DROPPED" },
  });
  return result.count;
}

/** Ensures older approved applications also receive the one-day warning after deployment. */
export async function queueUpcomingDeadlineWarnings(now = new Date()): Promise<number> {
  const prisma = getPrisma();
  const applications = await prisma.application.findMany({
    where: {
      status: "APPROVED",
      completionStatus: "IN_PROGRESS",
      expiresAt: { gt: now, lte: new Date(now.getTime() + 24 * 60 * 60_000) },
    },
    select: {
      id: true, studentId: true, expiresAt: true,
      program: { select: { title: true } },
      student: { select: { email: true, name: true } },
    },
  });

  for (const application of applications) {
    await enqueueJob("EMAIL", {
      to: application.student.email,
      templateKey: "internship_deadline_warning",
      userId: application.studentId,
      applicationId: application.id,
      variables: {
        recipientName: application.student.name ?? "Student",
        programTitle: application.program.title,
        deadline: formatDateTime(application.expiresAt),
        actionUrl: `${getBranding().appUrl}/student/internship`,
      },
    }, {
      dedupeKey: `internship-deadline-warning:${application.id}`,
      runAt: now,
      priority: 1,
    });
  }
  return applications.length;
}

/** Returns the student's application for a task/project program, closing it if expired. */
export async function getActiveApplicationForProgram(studentId: string, programId: string) {
  const prisma = getPrisma();
  const application = await prisma.application.findFirst({ where: { studentId, programId }, orderBy: { createdAt: "desc" } });
  if (!application || application.status !== "APPROVED") throw new ForbiddenError(application?.status === "EXPIRED" ? "This internship expired after one month. Apply again to restart it." : "Your internship application is not approved.");
  if (application.completionStatus !== "COMPLETED" && application.expiresAt <= new Date()) {
    await prisma.application.updateMany({ where: { id: application.id, status: "APPROVED" }, data: { status: "EXPIRED", completionStatus: "DROPPED" } });
    throw new ForbiddenError("This internship expired after one month. Apply again to restart it.");
  }
  return application;
}

export async function getActiveApplication(studentId: string, applicationId?: string | null) {
  const prisma = getPrisma();
  const include = { program: true, domain: { select: { name: true } } } as const;
  const base = { studentId, status: "APPROVED" as const };
  if (applicationId) {
    const chosen = await prisma.application.findFirst({ where: { ...base, id: applicationId }, include });
    if (chosen) return { active: chosen, all: [chosen] };
  }
  const active = await prisma.application.findFirst({
    where: { ...base, completionStatus: { not: "COMPLETED" } },
    orderBy: { createdAt: "desc" },
    include,
  }) ?? await prisma.application.findFirst({ where: base, orderBy: { createdAt: "desc" }, include });
  return { active, all: active ? [active] : [] };
}

export function assertApproved(application: { status: string; expiresAt?: Date }): void {
  if (application.status !== "APPROVED") throw new ForbiddenError(application.status === "EXPIRED" ? "This internship expired after one month. Apply again to restart it." : "Your application has not been approved yet.");
  if (application.expiresAt && application.expiresAt <= new Date()) throw new ForbiddenError("This internship expired after one month. Apply again to restart it.");
}
