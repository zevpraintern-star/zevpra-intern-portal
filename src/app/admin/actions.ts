"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath, revalidateTag } from "next/cache";
import { z } from "zod";

import { bool, num, runAction, str, strList, type ActionState } from "@/lib/api/action";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/lib/api/errors";
import { requestMeta } from "@/lib/api/request";
import { actorOf, can, requireStaff } from "@/lib/auth/guards";
import { getPrisma } from "@/lib/db/prisma";
import { hashPassword, verifyPassword } from "@/lib/security/crypto";
import { slugify } from "@/lib/utils/text";
import { audit } from "@/server/services/audit";
import { assignTaskToEnrolled, decideApplication } from "@/server/services/applications";
import { regenerateCertificatePdf, releaseFreeCertificate, revokeCertificate } from "@/server/services/certificates";
import { reviewProjectSubmission } from "@/server/services/projects";
import { clearSettingsCache, isHardTierEnabled, setSetting } from "@/server/services/settings";
import { reviewTaskSubmission } from "@/server/services/tasks";
import { submitMentorReview } from "@/server/services/reviews";
import { issueStaffInvitation } from "@/server/services/staff-invitations";
import { appointAmbassadorByEmail, completeAmbassadorProgram, removeAmbassadorApplication, reviewAmbassadorApplication, setAmbassadorStatus } from "@/server/services/ambassadors";

async function ctx(permission: string) {
  const staff = await requireStaff(permission);
  const meta = requestMeta(await headers());
  const actor = actorOf(staff, meta);
  await audit(actor, "USER_ACTIVITY", "AdminAction", null, { operation: permission, outcome: "attempted" });
  return { staff, actor };
}

const lines = (form: FormData, key: string): string[] =>
  (str(form, key) ?? "").split(/\r?\n|,/).map((s) => s.trim()).filter(Boolean).slice(0, 40);
const date = (form: FormData, key: string): Date | null => {
  const v = str(form, key);
  if (!v) return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw new ValidationError("Enter a valid date.", [{ field: key, message: "Enter a valid date." }]);
  return d;
};

async function uniqueSlug(base: string, exists: (slug: string) => Promise<boolean>): Promise<string> {
  const root = slugify(base) || "item";
  let slug = root;
  for (let i = 2; await exists(slug); i += 1) slug = `${root}-${i}`;
  return slug;
}

// ---- Applications & students ------------------------------------------------

export async function reviewApplicationAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { actor } = await ctx("applications.review");
    await decideApplication(actor, { applicationId: str(form, "applicationId") as string, decision: str(form, "decision") as "APPROVED", reason: str(form, "reason") });
    revalidatePath("/admin", "layout");
    redirect("/admin/applications?flash=application_reviewed");
  });
}

export async function setStudentStatusAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { staff, actor } = await ctx("students.manage");
    const userId = z.string().uuid().parse(str(form, "userId"));
    const status = z.enum(["ACTIVE", "SUSPENDED"]).parse(str(form, "status"));
    const target = await getPrisma().user.findFirst({ where: { id: userId, roles: { some: { role: { key: "STUDENT" } } } }, select: { id: true, status: true } });
    if (!target) throw new NotFoundError("Student not found.");
    if (target.status === "DELETED" && (!staff.isSuperAdmin || status !== "ACTIVE")) {
      throw new ForbiddenError("Only a super administrator can restore a removed student account.");
    }
    if (target.status === status) return status === "SUSPENDED" ? "Student is already suspended." : "Student is already active.";
    await getPrisma().user.update({ where: { id: userId }, data: { status } });
    if (status === "SUSPENDED") await getPrisma().session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: "account_suspended" } });
    await audit(actor, status === "SUSPENDED" ? "STUDENT_SUSPENDED" : "STUDENT_REACTIVATED", "User", userId, { reason: str(form, "reason") });
    revalidatePath("/admin", "layout");
    revalidatePath("/admin/students");
    revalidatePath(`/admin/students/${userId}`);
    return status === "SUSPENDED" ? "Student suspended and signed out." : "Student reactivated.";
  });
}

export async function reviewAmbassadorAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { actor } = await ctx("students.manage");
    const decision = z.enum(["APPROVED", "REJECTED"]).parse(str(form, "decision"));
    await reviewAmbassadorApplication(actor, z.string().uuid().parse(str(form, "applicationId")), decision, str(form, "reason"));
    revalidatePath("/admin/ambassadors");
    revalidatePath("/student/ambassador");
    redirect("/admin/ambassadors?flash=ambassador_reviewed");
  });
}

export async function completeAmbassadorAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { actor } = await ctx("students.manage");
    await completeAmbassadorProgram(actor, z.string().uuid().parse(str(form, "applicationId")));
    revalidatePath("/admin/ambassadors");
    revalidatePath("/student/ambassador");
    redirect("/admin/ambassadors?flash=ambassador_completed");
  });
}

export async function setAmbassadorStatusAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { actor } = await ctx("students.manage");
    await setAmbassadorStatus(actor, z.string().uuid().parse(str(form, "applicationId")), z.enum(["APPROVED", "SUSPENDED"]).parse(str(form, "status")));
    revalidatePath("/admin/ambassadors"); revalidatePath("/student/ambassador");
    redirect("/admin/ambassadors?flash=ambassador_status");
  });
}

export async function removeAmbassadorAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { staff, actor } = await ctx("students.manage");
    if (!staff.isSuperAdmin) throw new ForbiddenError("Only a super administrator can permanently remove an ambassador.");
    if (str(form, "confirmation") !== "DELETE") throw new ValidationError("Confirm permanent removal before continuing.");
    await removeAmbassadorApplication(actor, z.string().uuid().parse(str(form, "applicationId")));
    revalidatePath("/admin/ambassadors");
    revalidatePath("/student/ambassador");
    redirect("/admin/ambassadors?flash=ambassador_removed");
  });
}

export async function directAppointAmbassadorAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { staff, actor } = await ctx("students.manage");
    const bypassEligibility = bool(form, "bypassEligibility");
    if (bypassEligibility && !staff.isSuperAdmin) throw new ForbiddenError("Only a super administrator can bypass the five-certificate requirement.");
    await appointAmbassadorByEmail(z.string().email().parse(str(form, "email")), actor, bypassEligibility);
    revalidatePath("/admin/ambassadors");
    revalidatePath("/student/ambassador");
    redirect("/admin/ambassadors?flash=ambassador_direct");
  });
}

export async function deleteStudentAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { actor } = await ctx("admins.manage");
    const userId = z.string().uuid().parse(str(form, "userId"));
    if (str(form, "confirmation") !== "DELETE") {
      throw new ValidationError("Confirm removal before continuing.");
    }

    const target = await getPrisma().user.findFirst({
      where: { id: userId, roles: { some: { role: { key: "STUDENT" } } } },
      select: { id: true, status: true },
    });
    if (!target) throw new NotFoundError("Student not found.");

    await getPrisma().$transaction(async (tx) => {
      // Certificates restrict User deletion, so remove them explicitly first.
      // Other student-owned records cascade from User according to the schema.
      await tx.certificate.deleteMany({ where: { studentId: userId } });
      await tx.user.delete({ where: { id: userId } });
    });
    await audit(actor, "STUDENT_DELETED", "User", userId, { reason: str(form, "reason"), permanent: true });
    revalidatePath("/admin", "layout");
    revalidatePath("/admin/students");
    revalidatePath(`/admin/students/${userId}`);
    return "Student account and linked records permanently deleted. Their email can be used to register again.";
  });
}

// ---- Programs, tasks, projects ----------------------------------------------

export async function saveProgramAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { staff, actor } = await ctx("programs.manage");
    const id = str(form, "id");
    const data = z.object({
      title: z.string().trim().min(4).max(200), domainId: z.string().uuid(), summary: z.string().trim().min(10).max(500),
      durationWeeks: z.coerce.number().int().min(1).max(52), difficulty: z.enum(["BEGINNER", "INTERMEDIATE", "ADVANCED"]),
      status: z.enum(["DRAFT", "PUBLISHED", "CLOSED", "ARCHIVED"]), minTasksForCompletion: z.coerce.number().int().min(0).max(200),
    }).parse({ title: str(form, "title"), domainId: str(form, "domainId"), summary: str(form, "summary"), durationWeeks: str(form, "durationWeeks"), difficulty: str(form, "difficulty"), status: str(form, "status"), minTasksForCompletion: str(form, "minTasksForCompletion") ?? "0" });
    const common = {
      ...data, description: str(form, "description"), durationLabel: `${data.durationWeeks} Weeks`, skills: lines(form, "skills"), prerequisites: lines(form, "prerequisites"),
      learningOutcomes: lines(form, "learningOutcomes"), certificateRequirements: str(form, "certificateRequirements"),
      startDate: date(form, "startDate"), endDate: date(form, "endDate"), isFeatured: bool(form, "isFeatured"),
    };
    if (id) {
      const existing = await getPrisma().internshipProgram.findUnique({ where: { id }, select: { status: true } });
      if (!existing) throw new NotFoundError("Program not found.");
      await getPrisma().internshipProgram.update({ where: { id }, data: { ...common, ...(data.status === "PUBLISHED" && existing.status !== "PUBLISHED" ? { publishedAt: new Date() } : {}) } });
      await audit(actor, "PROGRAM_UPDATED", "InternshipProgram", id, { status: data.status });
    } else {
      const slug = await uniqueSlug(data.title, async (s) => Boolean(await getPrisma().internshipProgram.findUnique({ where: { slug: s }, select: { id: true } })));
      const created = await getPrisma().internshipProgram.create({ data: { ...common, slug, createdById: staff.userId, publishedAt: data.status === "PUBLISHED" ? new Date() : null } });
      await audit(actor, "PROGRAM_CREATED", "InternshipProgram", created.id);
    }
    revalidatePath("/admin", "layout"); revalidatePath("/internships"); revalidatePath("/");
    return "Program saved.";
  });
}

export async function deleteProgramAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { actor } = await ctx("programs.manage");
    const id = z.string().uuid().parse(str(form, "id"));
    if (str(form, "confirmation") !== "DELETE") {
      throw new ValidationError("Confirm deletion before continuing.");
    }

    const program = await getPrisma().internshipProgram.findUnique({
      where: { id },
      select: { id: true, title: true },
    });
    if (!program) throw new NotFoundError("Internship not found.");

    const [applications, taskSubmissions, projectSubmissions] = await Promise.all([
      getPrisma().application.count({ where: { programId: id } }),
      getPrisma().taskSubmission.count({ where: { task: { programId: id } } }),
      getPrisma().projectSubmission.count({ where: { project: { programId: id } } }),
    ]);
    if (applications + taskSubmissions + projectSubmissions > 0) {
      throw new ConflictError("This internship has student applications or submissions. Archive it instead to preserve their records.");
    }

    try {
      await getPrisma().internshipProgram.delete({ where: { id } });
    } catch (error) {
      if ((error as { code?: string }).code === "P2003") {
        throw new ConflictError("This internship is linked to student records. Archive it instead to preserve their records.");
      }
      throw error;
    }
    await audit(actor, "PROGRAM_DELETED", "InternshipProgram", id, { title: program.title });
    revalidatePath("/admin", "layout");
    revalidatePath("/admin/programs");
    revalidatePath("/admin/domains");
    revalidatePath("/internships");
    revalidatePath("/");
    return "Internship deleted.";
  });
}

export async function saveTaskAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { staff, actor } = await ctx("tasks.manage");
    const id = str(form, "id");
    const data = z.object({
      programId: z.string().uuid(), title: z.string().trim().min(3).max(200), description: z.string().trim().min(10).max(8000),
      difficulty: z.enum(["BEGINNER", "INTERMEDIATE", "ADVANCED"]), submissionType: z.enum(["FILE", "GITHUB_LINK", "LIVE_URL", "TEXT", "MIXED"]),
      maxAttempts: z.coerce.number().int().min(1).max(10), points: z.coerce.number().int().min(1).max(1000), sortOrder: z.coerce.number().int().min(0).max(10000),
      status: z.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]),
    }).parse({ programId: str(form, "programId"), title: str(form, "title"), description: str(form, "description"), difficulty: str(form, "difficulty"), submissionType: str(form, "submissionType"), maxAttempts: str(form, "maxAttempts") ?? "3", points: str(form, "points") ?? "10", sortOrder: str(form, "sortOrder") ?? "0", status: str(form, "status") });
    const common = { ...data, domainId: str(form, "domainId") ?? null, instructions: str(form, "instructions"), requiresGithubLink: bool(form, "requiresGithubLink"), deadline: date(form, "deadline") };
    const program = await getPrisma().internshipProgram.findUnique({ where: { id: data.programId }, select: { id: true, status: true } });
    if (!program) throw new NotFoundError("The selected internship does not exist.");
    let taskId = id;
    if (id) {
      const before = await getPrisma().task.findUnique({ where: { id }, select: { status: true } });
      if (!before) throw new NotFoundError("Task not found.");
      await getPrisma().task.update({ where: { id }, data: { ...common, ...(data.status === "PUBLISHED" && before.status !== "PUBLISHED" ? { publishedAt: new Date() } : {}) } });
      await audit(actor, "TASK_UPDATED", "Task", id, { status: data.status });
    } else {
      const slug = await uniqueSlug(`${data.title}`, async (s) => Boolean(await getPrisma().task.findFirst({ where: { programId: data.programId, slug: s }, select: { id: true } })));
      const created = await getPrisma().task.create({ data: { ...common, slug, createdById: staff.userId, publishedAt: data.status === "PUBLISHED" ? new Date() : null } });
      taskId = created.id;
      await audit(actor, "TASK_CREATED", "Task", created.id);
    }
    const assigned = data.status === "PUBLISHED" && taskId ? await assignTaskToEnrolled(taskId) : 0;
    revalidatePath("/admin", "layout");
    return assigned > 0 ? `Task saved and assigned to ${assigned} enrolled student${assigned === 1 ? "" : "s"}.` : "Task saved.";
  });
}

export async function saveProjectAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { staff, actor } = await ctx("projects.manage");
    const id = str(form, "id");
    const data = z.object({
      programId: z.string().uuid(), title: z.string().trim().min(3).max(200), description: z.string().trim().min(10).max(8000),
      maxScore: z.coerce.number().int().min(1).max(1000), sortOrder: z.coerce.number().int().min(0).max(10000), status: z.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]),
      difficulty: z.enum(["BEGINNER", "INTERMEDIATE", "ADVANCED"]),
    }).parse({ programId: str(form, "programId"), title: str(form, "title"), description: str(form, "description"), maxScore: str(form, "maxScore") ?? "100", sortOrder: str(form, "sortOrder") ?? "0", status: str(form, "status"), difficulty: str(form, "difficulty") ?? "BEGINNER" });
    if (data.difficulty === "ADVANCED" && !(await isHardTierEnabled())) {
      throw new ValidationError("The Hard tier is disabled.", [{ field: "difficulty", message: "Enable hard_tier_enabled in settings to use the Hard tier." }]);
    }
    const common = { ...data, requirements: lines(form, "requirements"), skills: lines(form, "skills"), requiresLiveUrl: bool(form, "requiresLiveUrl"), deadline: date(form, "deadline"), requiresGithubLink: true, isFinalProject: true, submissionMethod: "GITHUB_LINK" as const };
    if (id) {
      const before = await getPrisma().project.findUnique({ where: { id }, select: { status: true } });
      if (!before) throw new NotFoundError("Project not found.");
      await getPrisma().project.update({ where: { id }, data: { ...common, ...(data.status === "PUBLISHED" && before.status !== "PUBLISHED" ? { publishedAt: new Date() } : {}) } });
      await audit(actor, "PROJECT_UPDATED", "Project", id);
    } else {
      const slug = await uniqueSlug(data.title, async (s) => Boolean(await getPrisma().project.findFirst({ where: { programId: data.programId, slug: s }, select: { id: true } })));
      const created = await getPrisma().project.create({ data: { ...common, slug, createdById: staff.userId, publishedAt: data.status === "PUBLISHED" ? new Date() : null } });
      await audit(actor, "PROJECT_CREATED", "Project", created.id);
    }
    revalidatePath("/admin", "layout");
    return "Project saved.";
  });
}

// ---- Reviews -----------------------------------------------------------------

export async function mentorReviewTaskAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { staff, actor } = await ctx("tasks.review");
    if (staff.primaryRole !== "MENTOR") throw new ForbiddenError("Only a mentor can submit a first-level recommendation.");
    await submitMentorReview(actor, "task", {
      submissionId: str(form, "submissionId") as string,
      recommendation: z.enum(["RECOMMEND_APPROVAL", "RECOMMEND_REVISION"]).parse(str(form, "recommendation")),
      comments: str(form, "comments") as string,
    });
    revalidatePath("/admin", "layout");
    redirect("/admin/submissions?flash=mentor_review_forwarded");
  });
}

export async function mentorReviewProjectAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { staff, actor } = await ctx("projects.review");
    if (staff.primaryRole !== "MENTOR") throw new ForbiddenError("Only a mentor can submit a first-level recommendation.");
    await submitMentorReview(actor, "project", {
      submissionId: str(form, "submissionId") as string,
      recommendation: z.enum(["RECOMMEND_APPROVAL", "RECOMMEND_REVISION"]).parse(str(form, "recommendation")),
      comments: str(form, "comments") as string,
    });
    revalidatePath("/admin", "layout");
    redirect("/admin/submissions?flash=mentor_review_forwarded");
  });
}

export async function reviewTaskAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { staff, actor } = await ctx("tasks.review");
    if (!staff.isSuperAdmin) throw new ForbiddenError("Only a Super Admin can make the final task decision.");
    await reviewTaskSubmission(actor, { submissionId: str(form, "submissionId") as string, decision: str(form, "decision") as "APPROVED", feedback: str(form, "feedback") as string, pointsAwarded: num(form, "pointsAwarded") } as never);
    revalidatePath("/admin", "layout");
    redirect("/admin/submissions?flash=task_reviewed");
  });
}

export async function reviewProjectAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { staff, actor } = await ctx("projects.review");
    if (!staff.isSuperAdmin) throw new ForbiddenError("Only a Super Admin can make the final project decision.");
    const decision = str(form, "decision");
    // Approving a project completes the internship and calculates certificate eligibility,
    // so it needs completions.review in addition to ordinary project review permission.
    if (decision === "APPROVED" && !can(staff, "completions.review")) throw new ForbiddenError("Only an administrator can approve a final project.");
    await reviewProjectSubmission(actor, { submissionId: str(form, "submissionId") as string, decision: decision as "APPROVED", feedback: str(form, "feedback") as string, score: num(form, "score") } as never);
    revalidatePath("/admin", "layout");
    redirect(`/admin/submissions?flash=${decision === "APPROVED" ? "project_approved" : "project_reviewed"}`);
  });
}

export async function releaseCertificateAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { actor } = await ctx("certificates.issue");
    const applicationId = z.string().uuid().parse(str(form, "applicationId"));
    const certificate = await releaseFreeCertificate(applicationId, actor);
    revalidatePath("/admin", "layout");
    revalidatePath("/student", "layout");
    redirect(`/admin/certificates?flash=${certificate.status === "GENERATED" ? "certificate_released" : "certificate_release_queued"}`);
  });
}

export async function regenerateCertificateAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { actor } = await ctx("certificates.issue");
    const certificateId = z.string().uuid().parse(str(form, "certificateId"));
    await regenerateCertificatePdf(actor, certificateId);
    revalidatePath("/student", "layout");
    revalidatePath("/admin", "layout");
    redirect("/admin/certificates?flash=certificate_regenerated");
  });
}

export async function revokeCertificateAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { actor } = await ctx("certificates.revoke");
    const reason = z.string().trim().min(5, "Give a reason (min 5 characters).").max(500).parse(str(form, "reason") ?? "");
    await revokeCertificate(actor, z.string().uuid().parse(str(form, "certificateId")), reason);
    revalidatePath("/admin", "layout");
    redirect("/admin/certificates?flash=certificate_revoked");
  });
}

// ---- Domains & content --------------------------------------------------------

export async function saveDomainAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { staff, actor } = await ctx("domains.manage");
    const id = str(form, "id");
    const data = z.object({ categoryId: z.string().uuid(), name: z.string().trim().min(2).max(120), sortOrder: z.coerce.number().int().min(0).max(10000) }).parse({ categoryId: str(form, "categoryId"), name: str(form, "name"), sortOrder: str(form, "sortOrder") ?? "0" });
    const common = { ...data, shortDescription: str(form, "shortDescription"), description: str(form, "description"), iconName: str(form, "iconName"), isFeatured: bool(form, "isFeatured"), isActive: form.has("isActive") ? bool(form, "isActive") : true };
    if (id) {
      await getPrisma().domain.update({ where: { id }, data: common });
      await audit(actor, "DOMAIN_UPDATED", "Domain", id);
    } else {
      const slug = await uniqueSlug(data.name, async (s) => Boolean(await getPrisma().domain.findUnique({ where: { slug: s }, select: { id: true } })));
      const created = await getPrisma().domain.create({ data: { ...common, slug, createdById: staff.userId } });
      await audit(actor, "DOMAIN_CREATED", "Domain", created.id);
    }
    revalidatePath("/admin", "layout"); revalidatePath("/domains"); revalidatePath("/");
    return "Domain saved.";
  });
}

export async function deleteDomainAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { actor } = await ctx("domains.manage");
    const id = z.string().uuid().parse(str(form, "id"));
    const used = await getPrisma().internshipProgram.count({ where: { domainId: id } }) + (await getPrisma().application.count({ where: { domainId: id } }));
    if (used > 0) {
      await getPrisma().domain.update({ where: { id }, data: { isActive: false } });
      await audit(actor, "DOMAIN_UPDATED", "Domain", id, { deactivated: true });
      revalidatePath("/admin", "layout"); revalidatePath("/domains");
      return "This domain is in use, so it was hidden instead of deleted.";
    }
    await getPrisma().domain.delete({ where: { id } });
    await audit(actor, "DOMAIN_DELETED", "Domain", id);
    revalidatePath("/admin", "layout"); revalidatePath("/domains"); revalidatePath("/");
    return "Domain deleted.";
  });
}

export async function saveCategoryAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { actor } = await ctx("domains.manage");
    const name = z.string().trim().min(2).max(100).parse(str(form, "name"));
    const slug = await uniqueSlug(name, async (s) => Boolean(await getPrisma().domainCategory.findUnique({ where: { slug: s }, select: { id: true } })));
    const row = await getPrisma().domainCategory.create({ data: { name, slug, description: str(form, "description"), sortOrder: num(form, "sortOrder") ?? 0 } });
    await audit(actor, "DOMAIN_CREATED", "DomainCategory", row.id);
    revalidatePath("/admin", "layout"); revalidatePath("/domains"); revalidatePath("/");
    return "Category created.";
  });
}

export async function saveFaqAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { actor } = await ctx("content.manage");
    const id = str(form, "id");
    const data = z.object({ question: z.string().trim().min(5).max(300), answer: z.string().trim().min(5).max(4000) }).parse({ question: str(form, "question"), answer: str(form, "answer") });
    const common = { ...data, category: str(form, "category") ?? "general", sortOrder: num(form, "sortOrder") ?? 0, isPublished: form.has("isPublished") ? bool(form, "isPublished") : true };
    const row = id ? await getPrisma().faq.update({ where: { id }, data: common }) : await getPrisma().faq.create({ data: common });
    await audit(actor, "SETTING_UPDATED", "Faq", row.id);
    revalidatePath("/admin", "layout"); revalidatePath("/faq");
    return "FAQ saved.";
  });
}

export async function deleteFaqAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { actor } = await ctx("content.manage");
    const id = z.string().uuid().parse(str(form, "id"));
    await getPrisma().faq.delete({ where: { id } });
    await audit(actor, "SETTING_UPDATED", "Faq", id, { deleted: true });
    revalidatePath("/admin", "layout"); revalidatePath("/faq");
    return "FAQ deleted.";
  });
}

export async function saveAnnouncementAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { staff, actor } = await ctx("announcements.manage");
    const data = z.object({ title: z.string().trim().min(3).max(200), body: z.string().trim().min(5).max(5000) }).parse({ title: str(form, "title"), body: str(form, "body") });
    const published = bool(form, "isPublished");
    const programId = str(form, "programId");
    const row = await getPrisma().announcement.create({ data: { ...data, audience: programId ? "INTERNSHIP" : "ALL", programId: programId ?? null, isPublished: published, publishedAt: published ? new Date() : null, createdById: staff.userId } });
    await audit(actor, "SETTING_UPDATED", "Announcement", row.id);
    revalidatePath("/admin", "layout");
    return published ? "Announcement published." : "Saved as draft.";
  });
}

export async function deleteAnnouncementAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { actor } = await ctx("announcements.manage");
    const id = z.string().uuid().parse(str(form, "id"));
    await getPrisma().announcement.delete({ where: { id } });
    await audit(actor, "SETTING_UPDATED", "Announcement", id, { deleted: true });
    revalidatePath("/admin", "layout");
    return "Announcement deleted.";
  });
}

export async function saveHomepageSectionAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { staff, actor } = await ctx("content.manage");
    const id = z.string().uuid().parse(str(form, "id"));
    await getPrisma().homepageSection.update({ where: { id }, data: { title: str(form, "title") ?? null, subtitle: str(form, "subtitle") ?? null, isEnabled: bool(form, "isEnabled"), updatedById: staff.userId } });
    await audit(actor, "SETTING_UPDATED", "HomepageSection", id);
    revalidatePath("/admin", "layout"); revalidatePath("/");
    return "Section saved.";
  });
}

export async function updateContactAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { staff, actor } = await ctx("messages.manage");
    const id = z.string().uuid().parse(str(form, "id"));
    const status = z.enum(["NEW", "IN_REVIEW", "RESOLVED", "SPAM"]).parse(str(form, "status"));
    await getPrisma().contactMessage.update({ where: { id }, data: { status, handledById: staff.userId, handledAt: new Date() } });
    await audit(actor, "CONTACT_HANDLED", "ContactMessage", id, { status });
    revalidatePath("/admin", "layout");
    return "Updated.";
  });
}

// ---- Settings ------------------------------------------------------------------


export async function savePlatformSettingsAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { staff, actor } = await ctx("settings.manage");
    const set = (key: string, value: string | boolean, type: "STRING" | "BOOLEAN") => setSetting(key, value, type, staff.userId, { category: "platform" });
    await set("application_auto_approve", bool(form, "autoApprove"), "BOOLEAN");

    // Save the Hard tier setting when the form supplies a value.
    const hardTierValue = form.get("hardTier");
    let hardTierForAudit: boolean | undefined;

    if (hardTierValue === "on" || hardTierValue === "true" || hardTierValue === "1") {
      await set("hard_tier_enabled", "true", "STRING");
      hardTierForAudit = true;
    } else if (hardTierValue === "false" || hardTierValue === "0") {
      await set("hard_tier_enabled", "false", "STRING");
      hardTierForAudit = false;
    }

    const disclaimer = str(form, "certificateDisclaimer");
    if (disclaimer) await set("certificate_disclaimer", disclaimer, "STRING");

    clearSettingsCache();

    await audit(actor, "SETTING_UPDATED", "AppSetting", "platform", {
      autoApprove: bool(form, "autoApprove"),
      ...(hardTierForAudit !== undefined ? { hardTier: hardTierForAudit } : {}),
    });

    revalidatePath("/admin", "layout");
    revalidatePath("/student", "layout");

    return "Settings saved.";
  });
}


// ---- Staff accounts -------------------------------------------------------------

const strongPassword = z.string().min(12, "Use at least 12 characters.").max(128).regex(/[a-z]/, "Add a lowercase letter.").regex(/[A-Z]/, "Add an uppercase letter.").regex(/\d/, "Add a number.");

export async function createStaffAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { staff, actor } = await ctx("admins.manage");
    const data = z.object({ email: z.string().trim().toLowerCase().email().max(255), name: z.string().trim().min(2).max(120), role: z.enum(["MENTOR", "ADMIN", "SUPER_ADMIN"]), password: z.string().max(128).optional() })
      .parse({ email: str(form, "email"), name: str(form, "name"), role: str(form, "role"), password: str(form, "password") });
    const existing = await getPrisma().user.findUnique({
      where: { email: data.email },
      select: { id: true, status: true, roles: { select: { role: { select: { key: true } } } } },
    });
    const restoringDeletedMentor = Boolean(
      existing?.status === "DELETED" && data.role === "MENTOR" && staff.isSuperAdmin &&
      existing.roles.every((r) => r.role.key === "STUDENT"),
    );
    const promotingExistingStudent = Boolean(
      existing?.status === "ACTIVE" && data.role === "MENTOR" && staff.isSuperAdmin &&
      existing.roles.length === 1 && existing.roles[0]?.role.key === "STUDENT",
    );
    if (existing?.status === "DELETED" && !restoringDeletedMentor) {
      if (data.role === "MENTOR" && !staff.isSuperAdmin) {
        throw new ForbiddenError("Only a super administrator can restore a deleted account as a mentor.");
      }
      throw new ConflictError("This email belongs to a deleted account. A super administrator can restore it as a mentor by creating a mentor invitation.");
    }
    if (existing?.roles.some((r) => ["STUDENT", "MENTOR", "ADMIN", "SUPER_ADMIN"].includes(r.role.key)) && !restoringDeletedMentor && !promotingExistingStudent) {
      if (data.role === "MENTOR" && existing.roles.some((r) => r.role.key === "STUDENT") && !staff.isSuperAdmin) {
        throw new ForbiddenError("Only a super administrator can appoint an existing student as a mentor.");
      }
      throw new ConflictError("An account with this email already has a role. Change its role from the existing account instead.");
    }
    const role = await getPrisma().role.findUniqueOrThrow({ where: { key: data.role } });
    const passwordHash = data.role === "MENTOR"
      ? null
      : await hashPassword(strongPassword.parse(data.password ?? ""));
    const user = existing
      ? await getPrisma().$transaction(async (tx) => {
          const updated = await tx.user.update({ where: { id: existing.id }, data: { name: data.name, status: "ACTIVE", passwordHash, emailVerifiedAt: data.role === "MENTOR" ? null : new Date() } });
          await tx.userRole.create({ data: { userId: updated.id, roleId: role.id } });
          if (restoringDeletedMentor || promotingExistingStudent) {
            await tx.session.updateMany({ where: { userId: updated.id, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: restoringDeletedMentor ? "account_restored_for_mentor_invitation" : "student_promoted_for_mentor_invitation" } });
          }
          return updated;
        })
      : await getPrisma().$transaction(async (tx) => {
          const created = await tx.user.create({ data: { email: data.email, name: data.name, status: "ACTIVE", passwordHash, emailVerifiedAt: data.role === "MENTOR" ? null : new Date() } });
          await tx.userRole.create({ data: { userId: created.id, roleId: role.id } });
          return created;
        });
    await audit(actor, "ADMIN_CREATED", "User", user.id, { role: data.role, email: data.email, restoredUnassignedAccount: Boolean(existing && !restoringDeletedMentor && !promotingExistingStudent), restoredDeletedAccountAsMentor: restoringDeletedMentor, addedMentorRoleToStudent: promotingExistingStudent });
    const invitation = data.role === "MENTOR" ? await issueStaffInvitation(user) : null;
    revalidatePath("/admin", "layout");
    if (data.role === "MENTOR") {
      return invitation?.delivered
        ? `${restoringDeletedMentor ? "Deleted account restored as a mentor." : promotingExistingStudent ? "Mentor role added to the existing student account." : "Mentor account created."} A secure setup invitation was emailed to ${data.email}.`
        : `${restoringDeletedMentor ? "Deleted account restored as a mentor." : promotingExistingStudent ? "Mentor role added to the existing student account." : "Mentor account created."} The invitation email could not be delivered. Check email configuration and use Send invitation again in the staff list.`;
    }
    return `${data.role.replace("_", " ").toLowerCase()} account created. Share the password through a secure channel; sign-in also needs an emailed code.`;
  });
}

export async function resendMentorInvitationAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { actor } = await ctx("admins.manage");
    const userId = z.string().uuid().parse(str(form, "userId"));
    const user = await getPrisma().user.findFirst({
      where: { id: userId, passwordHash: null, status: "ACTIVE", roles: { some: { role: { key: "MENTOR" } } } },
      select: { id: true, email: true, name: true },
    });
    if (!user) throw new NotFoundError("Pending mentor invitation not found.");
    const invitation = await issueStaffInvitation(user);
    await audit(actor, "ADMIN_CREATED", "User", user.id, { operation: "mentor_invitation_resent" });
    revalidatePath("/admin", "layout");
    return invitation.delivered
      ? `A new setup invitation was emailed to ${user.email}. Previous links are now invalid.`
      : "The invitation could not be delivered. Check the transactional email settings and try again.";
  });
}

export async function changeStaffRoleAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { staff, actor } = await ctx("admins.manage");
    const userId = z.string().uuid().parse(str(form, "userId"));
    const roleKey = z.enum(["MENTOR", "ADMIN", "SUPER_ADMIN"]).parse(str(form, "role"));
    if (userId === staff.userId) throw new ForbiddenError("You cannot change your own role.");
    const prisma = getPrisma();
    const current = await prisma.userRole.findMany({ where: { userId, role: { key: { in: ["MENTOR", "ADMIN", "SUPER_ADMIN"] } } }, include: { role: true } });
    if (current.length === 0) throw new NotFoundError("Staff account not found.");
    if (current.some((r) => r.role.key === "SUPER_ADMIN") && roleKey !== "SUPER_ADMIN") {
      const supers = await prisma.userRole.count({ where: { role: { key: "SUPER_ADMIN" }, user: { status: "ACTIVE" } } });
      if (supers <= 1) throw new ConflictError("There must always be at least one active super administrator.");
    }
    const role = await prisma.role.findUniqueOrThrow({ where: { key: roleKey } });
    await prisma.$transaction([
      prisma.userRole.deleteMany({ where: { userId, roleId: { in: current.map((c) => c.roleId) } } }),
      prisma.userRole.create({ data: { userId, roleId: role.id } }),
      prisma.session.updateMany({ where: { userId, kind: "ADMIN", revokedAt: null }, data: { revokedAt: new Date(), revokedReason: "role_changed" } }),
    ]);
    await audit(actor, "ADMIN_ROLE_CHANGED", "User", userId, { from: current.map((c) => c.role.key), to: roleKey });
    revalidatePath("/admin", "layout");
    revalidateTag("role-permissions");
    return "Role changed. Their sessions were signed out so the new permissions apply immediately.";
  });
}

export async function removeStaffAccessAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { staff, actor } = await ctx("admins.manage");
    const userId = z.string().uuid().parse(str(form, "userId"));
    if (str(form, "confirmation") !== "REMOVE") throw new ValidationError("Confirm removal before continuing.");
    if (userId === staff.userId) throw new ForbiddenError("You cannot remove your own staff access.");

    const prisma = getPrisma();
    const current = await prisma.userRole.findMany({
      where: { userId, role: { key: { in: ["MENTOR", "ADMIN", "SUPER_ADMIN"] } } },
      include: { role: true },
    });
    if (current.length === 0) throw new NotFoundError("Staff account not found.");
    if (current.some((r) => r.role.key === "SUPER_ADMIN")) {
      const activeSuperAdmins = await prisma.userRole.count({
        where: { role: { key: "SUPER_ADMIN" }, user: { status: "ACTIVE" } },
      });
      const target = await prisma.user.findUnique({ where: { id: userId }, select: { status: true } });
      if (target?.status === "ACTIVE" && activeSuperAdmins <= 1) {
        throw new ConflictError("There must always be at least one active super administrator.");
      }
    }

    await prisma.$transaction([
      prisma.userRole.deleteMany({ where: { userId, roleId: { in: current.map((r) => r.roleId) } } }),
      prisma.session.updateMany({ where: { userId, kind: "ADMIN", revokedAt: null }, data: { revokedAt: new Date(), revokedReason: "staff_access_removed" } }),
    ]);
    await audit(actor, "ADMIN_ROLE_CHANGED", "User", userId, { removedStaffRoles: current.map((r) => r.role.key) });
    revalidatePath("/admin", "layout");
    revalidateTag("role-permissions");
    return "Staff access removed and admin sessions signed out. The user account and audit history were retained.";
  });
}

export async function setStaffStatusAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { staff, actor } = await ctx("admins.manage");
    const userId = z.string().uuid().parse(str(form, "userId"));
    const status = z.enum(["ACTIVE", "SUSPENDED"]).parse(str(form, "status"));
    if (userId === staff.userId) throw new ForbiddenError("You cannot suspend yourself.");
    const target = await getPrisma().user.findFirst({ where: { id: userId, roles: { some: { role: { key: { in: ["MENTOR", "ADMIN", "SUPER_ADMIN"] } } } } }, include: { roles: { include: { role: true } } } });
    if (!target) throw new NotFoundError("Staff account not found.");
    if (status === "SUSPENDED" && target.roles.some((r) => r.role.key === "SUPER_ADMIN") && (await getPrisma().userRole.count({ where: { role: { key: "SUPER_ADMIN" }, user: { status: "ACTIVE" } } })) <= 1) throw new ConflictError("There must always be at least one active super administrator.");
    await getPrisma().user.update({ where: { id: userId }, data: { status } });
    if (status === "SUSPENDED") await getPrisma().session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: "account_suspended" } });
    await audit(actor, "ADMIN_ROLE_CHANGED", "User", userId, { status });
    revalidatePath("/admin", "layout");
    return status === "SUSPENDED" ? "Account suspended." : "Account reactivated.";
  });
}

export async function changeOwnPasswordAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const staff = await requireStaff();
    const next = strongPassword.parse(str(form, "newPassword") ?? "");
    const user = await getPrisma().user.findUniqueOrThrow({ where: { id: staff.userId }, select: { passwordHash: true } });
    if (!user.passwordHash || !(await verifyPassword(str(form, "currentPassword") ?? "", user.passwordHash))) throw new ValidationError("Your current password is incorrect.", [{ field: "currentPassword", message: "Incorrect password." }]);
    await getPrisma().user.update({ where: { id: staff.userId }, data: { passwordHash: await hashPassword(next) } });
    await getPrisma().session.updateMany({ where: { userId: staff.userId, kind: "ADMIN", revokedAt: null, id: { not: staff.sessionId } }, data: { revokedAt: new Date(), revokedReason: "password_changed" } });
    return "Password changed. Other sessions were signed out.";
  });
}
