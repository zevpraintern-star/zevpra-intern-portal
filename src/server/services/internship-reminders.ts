import type { Prisma } from "@/generated/prisma/client";
import { getBranding } from "@/lib/config/branding";
import { getPrisma } from "@/lib/db/prisma";
import { formatDateTime } from "@/lib/utils/format";
import { enqueueJob } from "@/server/jobs/queue";

const REMINDER_DELAY_MS = 2 * 24 * 60 * 60 * 1000;
const SUPPORT_EMAIL = "zevpra.intern@gmail.com";

/**
 * Queues one reminder per 48-hour inactivity cycle. The dedupe key makes this
 * safe when the cron endpoint and a worker happen to run at the same time.
 */
export async function queueInternshipInactivityReminders(now = new Date()): Promise<number> {
  const prisma = getPrisma();
  const candidates = await prisma.application.findMany({
    where: {
      status: "APPROVED",
      completionStatus: "IN_PROGRESS",
      startedAt: { not: null, lte: new Date(now.getTime() - REMINDER_DELAY_MS) },
    },
    select: {
      id: true,
      studentId: true,
      programId: true,
      startedAt: true,
      selectedProjectId: true,
      program: { select: { title: true, endDate: true } },
      student: { select: { email: true, name: true } },
    },
  });

  let queued = 0;
  for (const application of candidates) {
    if (!application.startedAt) continue;

    const [taskActivity, projectActivity] = await Promise.all([
      prisma.taskAssignment.count({
        where: {
          studentId: application.studentId,
          status: { not: "ASSIGNED" },
          task: { programId: application.programId },
        },
      }),
      prisma.projectSubmission.count({
        where: {
          studentId: application.studentId,
          project: { programId: application.programId },
        },
      }),
    ]);

    // Selecting a project or making any task/project progress means the student
    // has started; reminders stop immediately after that activity is recorded.
    if (application.selectedProjectId || taskActivity > 0 || projectActivity > 0) continue;

    const cycle = Math.floor((now.getTime() - application.startedAt.getTime()) / REMINDER_DELAY_MS);
    if (cycle < 1) continue;

    const deadline = application.program.endDate ? formatDateTime(application.program.endDate) : "the deadline shown in your dashboard";
    const payload: Prisma.InputJsonValue = {
      to: application.student.email,
      templateKey: "internship_inactivity_reminder",
      userId: application.studentId,
      variables: {
        recipientName: application.student.name ?? "Student",
        programTitle: application.program.title,
        deadline,
        supportEmail: SUPPORT_EMAIL,
        actionUrl: `${getBranding().appUrl}/student/internship`,
      },
    };

    await enqueueJob("EMAIL", payload, {
      dedupeKey: `internship-inactivity:${application.id}:${cycle}`,
      priority: 1,
    });
    queued += 1;
  }

  return queued;
}
