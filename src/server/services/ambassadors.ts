import type { Prisma } from "@/generated/prisma/client";

import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/lib/api/errors";
import { getBranding } from "@/lib/config/branding";
import { getPrisma } from "@/lib/db/prisma";
import { formatDate } from "@/lib/utils/format";
import { randomCode } from "@/lib/security/crypto";
import { enqueueJob, kickJobs } from "@/server/jobs/queue";
import { audit, type Actor } from "@/server/services/audit";
import { notifyAndEmail } from "@/server/services/notifications";

export const AMBASSADOR_MIN_CERTIFICATES = 5;
export const AMBASSADOR_MONTHS = 2;
export const AMBASSADOR_TERMS_VERSION = "2026-12";

function addMonths(date: Date, months: number): Date {
  const result = new Date(date);
  result.setMonth(result.getMonth() + months);
  return result;
}

export async function getAmbassadorStatus(studentId: string) {
  const prisma = getPrisma();
  const [certificateCount, application] = await Promise.all([
    prisma.certificate.count({ where: { studentId, status: "GENERATED" } }),
    prisma.ambassadorApplication.findUnique({
      where: { studentId },
      include: { certificate: true },
    }),
  ]);
  return { certificateCount, eligible: certificateCount >= AMBASSADOR_MIN_CERTIFICATES, application };
}

/** Sends the one-time eligibility email when a student reaches five issued certificates. */
export async function queueAmbassadorEligibilityEmail(studentId: string): Promise<void> {
  const prisma = getPrisma();
  const certificateCount = await prisma.certificate.count({ where: { studentId, status: "GENERATED" } });
  if (certificateCount < AMBASSADOR_MIN_CERTIFICATES) return;
  const student = await prisma.user.findUnique({ where: { id: studentId }, select: { id: true, email: true, name: true } });
  if (!student) return;

  const payload: Prisma.InputJsonValue = {
    to: student.email,
    userId: student.id,
    templateKey: "ambassador_eligibility",
    variables: {
      recipientName: student.name ?? "Student",
      certificateCount,
      actionUrl: `${getBranding().appUrl}/student/ambassador`,
    },
  };
  await enqueueJob("EMAIL", payload, { dedupeKey: `ambassador-eligibility:${studentId}`, priority: 1 });
  kickJobs();
}

export async function applyForAmbassador(studentId: string, motivation: string | undefined, termsAccepted: boolean, actor: Actor) {
  const status = await getAmbassadorStatus(studentId);
  if (!status.eligible) throw new ForbiddenError(`You need at least ${AMBASSADOR_MIN_CERTIFICATES} issued internship certificates before applying.`);
  if (!termsAccepted) throw new ValidationError("Accept the ambassador terms and regulations before applying.");
  if (status.application && ["PENDING", "APPROVED"].includes(status.application.status)) {
    throw new ConflictError("You already have an active ambassador application.");
  }

  const prisma = getPrisma();
  const data = {
    status: "PENDING" as const,
    motivation: motivation?.slice(0, 2000) || null,
    termsVersion: AMBASSADOR_TERMS_VERSION,
    termsAcceptedAt: new Date(),
    appliedAt: new Date(),
    reviewedById: null,
    reviewedAt: null,
    rejectionReason: null,
    startDate: null,
    endDate: null,
    completedAt: null,
  };
  if (status.application) {
    await prisma.ambassadorApplication.update({ where: { studentId }, data });
  } else {
    await prisma.ambassadorApplication.create({ data: { studentId, ...data } });
  }
  await audit(actor, "USER_ACTIVITY", "AmbassadorApplication", studentId, { operation: "apply", certificateCount: status.certificateCount });
}

export async function listAmbassadorApplications(status?: "PENDING" | "APPROVED" | "REJECTED" | "COMPLETED") {
  return getPrisma().ambassadorApplication.findMany({
    where: status ? { status } : undefined,
    orderBy: { appliedAt: "asc" },
    include: {
      student: { select: { id: true, email: true, name: true, studentProfile: { select: { fullName: true, college: true, branch: true } } } },
      certificate: true,
    },
  });
}

export async function reviewAmbassadorApplication(actor: Actor, applicationId: string, decision: "APPROVED" | "REJECTED", reason?: string) {
  const prisma = getPrisma();
  const now = new Date();
  const application = await prisma.ambassadorApplication.findUnique({ where: { id: applicationId }, include: { student: { select: { email: true, name: true } } } });
  if (!application) throw new NotFoundError("Ambassador application not found.");
  if (application.status !== "PENDING") throw new ConflictError("This ambassador application has already been reviewed.");
  if (decision === "REJECTED" && !reason?.trim()) throw new ValidationError("A reason is required when rejecting an application.");

  const startDate = decision === "APPROVED" ? now : null;
  const endDate = decision === "APPROVED" ? addMonths(now, AMBASSADOR_MONTHS) : null;
  await prisma.ambassadorApplication.update({
    where: { id: applicationId },
    data: {
      status: decision,
      reviewedById: actor.userId,
      reviewedAt: now,
      rejectionReason: decision === "REJECTED" ? reason?.trim().slice(0, 1000) : null,
      startDate,
      endDate,
    },
  });

  await notifyAndEmail({
    userId: application.studentId,
    email: application.student.email,
    recipientName: application.student.name ?? "Student",
    type: "SYSTEM",
    title: decision === "APPROVED" ? "Campus ambassador offer" : "Ambassador application update",
    body: decision === "APPROVED" ? `Your campus ambassador application was accepted for a two-month term.` : `Your campus ambassador application was not accepted. ${reason ?? ""}`.trim(),
    link: "/student/ambassador",
    templateKey: decision === "APPROVED" ? "ambassador_accepted" : "ambassador_rejected",
    variables: {
      startDate: startDate ? formatDate(startDate) : "-",
      endDate: endDate ? formatDate(endDate) : "-",
      reason: reason ?? "",
    },
  });
  await audit(actor, "USER_ACTIVITY", "AmbassadorApplication", applicationId, { operation: decision.toLowerCase() });
}

export async function completeAmbassadorProgram(actor: Actor, applicationId: string) {
  const prisma = getPrisma();
  const application = await prisma.ambassadorApplication.findUnique({ where: { id: applicationId }, include: { student: { select: { id: true, email: true, name: true } } } });
  if (!application) throw new NotFoundError("Ambassador application not found.");
  if (application.status !== "APPROVED" || !application.startDate || !application.endDate) throw new ConflictError("Only an approved ambassador programme can be completed.");
  if (application.endDate > new Date()) throw new ValidationError(`This ambassador term ends on ${formatDate(application.endDate)}.`);
  const startDate = application.startDate;
  const endDate = application.endDate;

  const certificate = await prisma.$transaction(async (tx) => {
    const claimed = await tx.ambassadorApplication.updateMany({ where: { id: applicationId, status: "APPROVED" }, data: { status: "COMPLETED", completedAt: new Date() } });
    if (claimed.count === 0) throw new ConflictError("This ambassador programme was already completed.");
    return tx.ambassadorCertificate.create({
      data: {
        certificateId: `AMB-${randomCode(10)}`,
        applicationId,
        studentId: application.student.id,
        startDate,
        endDate,
      },
    });
  });

  await notifyAndEmail({
    userId: application.student.id,
    email: application.student.email,
    recipientName: application.student.name ?? "Student",
    type: "SYSTEM",
    title: "Certificate of appreciation issued",
    body: `Your ${AMBASSADOR_MONTHS}-month campus ambassador programme is complete. Certificate ID: ${certificate.certificateId}.`,
    link: "/student/ambassador",
    templateKey: "ambassador_completed",
    variables: { certificateId: certificate.certificateId, startDate: formatDate(certificate.startDate), endDate: formatDate(certificate.endDate) },
  });
  await audit(actor, "USER_ACTIVITY", "AmbassadorCertificate", certificate.id, { operation: "issued", certificateId: certificate.certificateId });
  return certificate;
}
