import type { Prisma } from "@/generated/prisma/client";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/lib/api/errors";
import { getBranding } from "@/lib/config/branding";
import { getPrisma } from "@/lib/db/prisma";
import { formatDate } from "@/lib/utils/format";
import { randomCode } from "@/lib/security/crypto";
import { enqueueJob, kickJobs } from "@/server/jobs/queue";
import { audit, type Actor } from "@/server/services/audit";
import { notify, notifyAndEmail } from "@/server/services/notifications";

export const AMBASSADOR_MIN_CERTIFICATES = 5;
export const AMBASSADOR_MONTHS = 2;
export const AMBASSADOR_TERMS_VERSION = "2026-12";
const AMBASSADOR_TERMS = [
  "This is a free and voluntary student programme. It is not employment, a paid role, a partnership, or a promise of a job, stipend, placement, earnings or future selection.",
  "Zevpra Intern does not claim government, university, UGC or AICTE approval for its internships, certificates or ambassador programme.",
  "Ambassadors may share approved public website information, guide interested students to the website and provide honest community feedback.",
  "Do not collect money, passwords, OTPs, private documents or unauthorised fees from students.",
  "Do not make unsupported accreditation, employment, earnings, placement or certificate claims. Use only approved public information.",
  "Respect privacy, intellectual property, anti-spam rules and applicable law. Misconduct, false claims, harassment, fraud or misuse of the website may end participation.",
  "After the full two-month term is completed and confirmed by an admin, the student may receive a certificate of appreciation for the completed months.",
];

function addMonths(date: Date, months: number): Date {
  const result = new Date(date);
  result.setMonth(result.getMonth() + months);
  return result;
}

async function ambassadorTermsPdf(studentName: string, startDate: Date, endDate: Date): Promise<string> {
  const pdf = await PDFDocument.create();
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const pageWidth = 595;
  const pageHeight = 842;
  const margin = 50;
  let page = pdf.addPage([pageWidth, pageHeight]);
  let y = pageHeight - margin;
  const lineHeight = 16;
  const wrap = (text: string, maxChars = 92) => text.match(new RegExp(`.{1,${maxChars}}(?:\\s|$)`, "g"))?.map((line) => line.trim()) ?? [text];
  const line = (text: string, font = regular, size = 10, gap = 8) => {
    for (const part of wrap(text)) {
      if (y < margin + 40) { page = pdf.addPage([pageWidth, pageHeight]); y = pageHeight - margin; }
      page.drawText(part, { x: margin, y, size, font, color: rgb(0.12, 0.16, 0.22) });
      y -= lineHeight;
    }
    y -= gap;
  };
  line("ZEVPRA INTERN", bold, 18, 2);
  line("CAMPUS AMBASSADOR OFFER AND TERMS", bold, 13, 14);
  line(`Student: ${studentName}`);
  line(`Programme term: ${formatDate(startDate)} to ${formatDate(endDate)}`);
  line("Offer letter", bold, 11, 4);
  line("We are pleased to appoint the student named above to the Zevpra Intern student campus ambassador programme for the stated two-month term. This letter records a voluntary community role and does not create an employment relationship.");
  line("Ambassador responsibilities", bold, 11, 4);
  line("Share approved public internship information, guide interested students to the website, and provide respectful, honest feedback about the student experience.");
  line("Terms and regulations", bold, 11, 4);
  for (const [index, term] of AMBASSADOR_TERMS.entries()) line(`${index + 1}. ${term}`, regular, 10, 3);
  line("Issued by Zevpra Intern. This document is an informational programme letter and is not a government, university, UGC or AICTE credential.", regular, 9, 0);
  pdf.setTitle("Zevpra Intern Campus Ambassador Offer and Terms");
  return Buffer.from(await pdf.save()).toString("base64");
}

async function sendAmbassadorOfferEmail(student: { id: string; email: string; name: string | null }, startDate: Date, endDate: Date): Promise<void> {
  const attachment = await ambassadorTermsPdf(student.name ?? "Student", startDate, endDate);
  await notify({ userId: student.id, type: "SYSTEM", title: "Campus ambassador offer", body: `Your two-month campus ambassador term runs from ${formatDate(startDate)} to ${formatDate(endDate)}. The offer letter and terms PDF are attached.`, link: "/student/ambassador" });
  await enqueueJob("EMAIL", {
    to: student.email,
    userId: student.id,
    templateKey: "ambassador_accepted",
    variables: { recipientName: student.name ?? "Student", startDate: formatDate(startDate), endDate: formatDate(endDate), actionUrl: `${getBranding().appUrl}/student/ambassador` },
    attachments: [{ filename: "zevpra-campus-ambassador-offer-and-terms.pdf", content: attachment, contentType: "application/pdf" }],
  } as Prisma.InputJsonValue, { priority: 1 });
  kickJobs();
}

export async function getAmbassadorStatus(studentId: string) {
  const prisma = getPrisma();
  const [certificateCount, application] = await Promise.all([
    prisma.certificate.count({ where: { studentId, status: "GENERATED" } }),
    prisma.ambassadorApplication.findUnique({
      where: { studentId },
      include: {
        certificate: true,
        student: {
          include: {
            ambassadorReferrals: {
              orderBy: { createdAt: "desc" },
              include: {
                referred: {
                  include: {
                    studentProfile: { include: { preferredDomain: true } },
                    applications: { select: { status: true, completionStatus: true, progressPercent: true, program: { select: { title: true } } } },
                  },
                },
              },
            },
          },
        },
      },
    }),
  ]);
  // A super-admin direct appointment creates an approved application even when
  // the student has fewer than five internship certificates. An approved
  // programme is already authorised, so it must remain accessible regardless
  // of the student's certificate count. Self-applied students still have to
  // meet the five-certificate requirement in applyForAmbassador below.
  const directlyApproved = application?.status === "APPROVED" || application?.status === "COMPLETED";
  return {
    certificateCount,
    eligible: certificateCount >= AMBASSADOR_MIN_CERTIFICATES || directlyApproved,
    directlyApproved,
    application: application ? { ...application, referrals: application.student.ambassadorReferrals } : null,
  };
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
  const rows = await getPrisma().ambassadorApplication.findMany({
    where: status ? { status } : undefined,
    orderBy: { appliedAt: "asc" },
    include: {
      student: { select: { id: true, email: true, name: true, studentProfile: { select: { fullName: true, college: true, branch: true } }, ambassadorReferrals: { include: { referred: { select: { id: true, email: true, name: true, phone: true, studentProfile: { include: { preferredDomain: true } }, applications: { select: { status: true, completionStatus: true } } } } }, orderBy: { createdAt: "desc" } } } },
      certificate: true,
    },
  });
  return rows.map((row) => ({ ...row, referrals: row.student.ambassadorReferrals }));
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
      referralCode: decision === "APPROVED" ? `AMB-${randomCode(10)}` : null,
    },
  });

  if (decision === "APPROVED" && startDate && endDate) {
    await sendAmbassadorOfferEmail({ id: application.studentId, email: application.student.email, name: application.student.name }, startDate, endDate);
  } else {
    await notifyAndEmail({
      userId: application.studentId, email: application.student.email, recipientName: application.student.name ?? "Student",
      type: "SYSTEM", title: "Ambassador application update", body: `Your campus ambassador application was not accepted. ${reason ?? ""}`.trim(),
      link: "/student/ambassador", templateKey: "ambassador_rejected", variables: { reason: reason ?? "" },
    });
  }
  await audit(actor, "USER_ACTIVITY", "AmbassadorApplication", applicationId, { operation: decision.toLowerCase() });
}

/** Super-admin override for appointing a known student directly by email. */
export async function appointAmbassadorByEmail(email: string, actor: Actor, bypassEligibility = false): Promise<void> {
  const prisma = getPrisma();
  const student = await prisma.user.findFirst({ where: { email: email.trim().toLowerCase(), roles: { some: { role: { key: "STUDENT" } } } }, select: { id: true, email: true, name: true } });
  if (!student) throw new NotFoundError("No student account was found for that email address.");
  if (!bypassEligibility) {
    const certificateCount = await prisma.certificate.count({ where: { studentId: student.id, status: "GENERATED" } });
    if (certificateCount < AMBASSADOR_MIN_CERTIFICATES) throw new ForbiddenError(`This student has only ${certificateCount} generated internship certificates. They need ${AMBASSADOR_MIN_CERTIFICATES} before appointment.`);
  }
  const existing = await prisma.ambassadorApplication.findUnique({ where: { studentId: student.id }, select: { id: true, status: true } });
  if (existing?.status === "APPROVED" || existing?.status === "COMPLETED") throw new ConflictError("This student already has an active or completed ambassador programme.");
  const startDate = new Date();
  const endDate = addMonths(startDate, AMBASSADOR_MONTHS);
  const referralCode = existing ? (await prisma.ambassadorApplication.findUnique({ where: { id: existing.id }, select: { referralCode: true } }))?.referralCode : null;
  const data = { status: "APPROVED" as const, termsVersion: AMBASSADOR_TERMS_VERSION, termsAcceptedAt: startDate, appliedAt: startDate, reviewedById: actor.userId, reviewedAt: startDate, rejectionReason: null, startDate, endDate, completedAt: null, referralCode: referralCode ?? `AMB-${randomCode(10)}` };
  if (existing) await prisma.ambassadorApplication.update({ where: { id: existing.id }, data });
  else await prisma.ambassadorApplication.create({ data: { studentId: student.id, ...data } });
  await sendAmbassadorOfferEmail(student, startDate, endDate);
  await audit(actor, "USER_ACTIVITY", "AmbassadorApplication", student.id, { operation: "direct_appointment" });
}

export async function getAmbassadorReferrals(ambassadorId: string) {
  return getPrisma().ambassadorReferral.findMany({
    where: { ambassadorId }, orderBy: { createdAt: "desc" },
    include: { referred: { include: { studentProfile: { include: { preferredDomain: true } }, applications: { select: { status: true, completionStatus: true, progressPercent: true, program: { select: { title: true } } } } } } },
  });
}

export async function setAmbassadorStatus(actor: Actor, applicationId: string, status: "APPROVED" | "SUSPENDED") {
  const prisma = getPrisma();
  const application = await prisma.ambassadorApplication.findUnique({ where: { id: applicationId } });
  if (!application) throw new NotFoundError("Ambassador not found.");
  await prisma.ambassadorApplication.update({ where: { id: applicationId }, data: { status } });
  if (status === "SUSPENDED") await prisma.session.updateMany({ where: { userId: application.studentId, kind: "STUDENT", revokedAt: null }, data: { revokedAt: new Date(), revokedReason: "ambassador_suspended" } });
  await audit(actor, "USER_ACTIVITY", "AmbassadorApplication", applicationId, { operation: status === "SUSPENDED" ? "suspend" : "reactivate" });
}

/** Permanently removes only the ambassador programme and its referral records. */
export async function removeAmbassadorApplication(actor: Actor, applicationId: string) {
  const prisma = getPrisma();
  const application = await prisma.ambassadorApplication.findUnique({ where: { id: applicationId }, select: { id: true, studentId: true } });
  if (!application) throw new NotFoundError("Ambassador not found.");

  await prisma.$transaction(async (tx) => {
    await tx.ambassadorReferral.deleteMany({ where: { ambassadorId: application.studentId } });
    // The appreciation certificate is related with onDelete: Cascade.
    await tx.ambassadorApplication.delete({ where: { id: application.id } });
  });
  await audit(actor, "USER_ACTIVITY", "AmbassadorApplication", application.id, { operation: "permanent_remove", studentId: application.studentId });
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
