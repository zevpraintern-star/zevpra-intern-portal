import Link from "next/link";

import { EmptyState, PageHeader, ProgressBar, Stat } from "@/components/dashboard/primitives";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert } from "@/components/ui/alert";
import { requireStudentPage } from "@/lib/auth/guards";
import { getPrisma } from "@/lib/db/prisma";
import { formatDate } from "@/lib/utils/format";
import { expireOverdueApplications, getActiveApplication } from "@/server/services/applications";
import { computeProgress } from "@/server/services/progress";

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ app?: string }> }) {
  const student = await requireStudentPage();
  const { app } = await searchParams;
  await expireOverdueApplications();
  const { active } = await getActiveApplication(student.userId, app);
  const [pending, recent, eligibleApplication, expiredApplications] = await Promise.all([
    getPrisma().application.findFirst({ where: { studentId: student.userId, status: "PENDING" }, include: { program: { select: { title: true } } } }),
    getPrisma().notification.findMany({ where: { userId: student.userId }, orderBy: { createdAt: "desc" }, take: 4 }),
    getPrisma().application.findFirst({
      where: { studentId: student.userId, certificateEligibleAt: { not: null } },
      orderBy: { certificateEligibleAt: "desc" },
      select: { id: true, certificates: { select: { status: true } } },
    }),
    getPrisma().application.findMany({
      where: { studentId: student.userId, status: "EXPIRED" },
      orderBy: { updatedAt: "desc" },
      include: { program: { select: { title: true, durationLabel: true } }, domain: { select: { name: true } } },
    }),
  ]);

  if (!active) {
    return (
      <>
        <PageHeader title={`Welcome${student.name ? `, ${student.name.split(" ")[0]}` : ""}`} description="Choose an internship to get started. It's free." />
        {pending ? (
          <EmptyState title="Your application is under review">We're reviewing your application for {pending.program.title}. You'll be notified by email.</EmptyState>
        ) : (
          <EmptyState title="You haven't applied yet">
            <Button asChild className="mt-3"><Link href="/student/internship">Browse internships</Link></Button>
          </EmptyState>
        )}
        {expiredApplications.length > 0 ? <ExpiredInternships applications={expiredApplications} /> : null}
      </>
    );
  }

  const progress = await computeProgress(active.id);
  const certificateStatus = eligibleApplication?.certificates.find((certificate) => certificate.status === "GENERATED")?.status
    ?? eligibleApplication?.certificates[0]?.status;
  const certStatus = certificateStatus === "PENDING" || (!certificateStatus && eligibleApplication)
    ? "AWAITING_RELEASE"
    : certificateStatus ?? "NOT_ELIGIBLE";

  let next = { label: "Open your tasks", href: "/student/tasks" };
  if (progress.tasksComplete && !progress.projectSelected) next = { label: "Choose your project", href: "/student/projects" };
  else if (progress.projectSelected && progress.projectStatus === null) next = { label: "Submit your GitHub repository", href: "/student/projects" };
  else if (progress.projectStatus === "CHANGES_REQUESTED" || progress.projectStatus === "REJECTED") next = { label: "Update your project", href: "/student/projects" };
  else if (eligibleApplication && certificateStatus === "GENERATED") next = { label: "View your certificate", href: "/student/certificate" };
  else if (eligibleApplication) next = { label: "Certificate awaiting admin release", href: "/student/certificate" };

  return (
    <>
      <PageHeader title="Dashboard" description={`${active.program.title} · ${active.domain.name}`} actions={<Button asChild><Link href={next.href}>{next.label}</Link></Button>} />
      <Alert className="mb-4" variant={active.expiresAt <= new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) ? "warning" : "info"} title="Internship deadline">Complete this internship by <strong>{formatDate(active.expiresAt)}</strong>. Unfinished internships close after one month from registration and require a new application.</Alert>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Stat label="Internship status" value={<StatusBadge value={active.completionStatus} />} hint={active.startedAt ? `Started ${formatDate(active.startedAt)}` : undefined} />
        <Stat label="Current domain" value={<span className="text-xl">{active.domain.name}</span>} />
        <Stat label="Progress" value={`${progress.percent}%`} />
        <Stat label="Completed tasks" value={`${progress.approvedTasks} / ${progress.totalTasks}`} />
        <Stat label="Pending tasks" value={Math.max(0, progress.totalTasks - progress.approvedTasks)} />
        <Stat label="Project status" value={<StatusBadge value={progress.projectStatus ?? (progress.tasksComplete ? "NOT_STARTED" : "LOCKED")} />} />
      </div>
      <Card className="mt-4"><CardContent className="space-y-3 pt-6"><ProgressBar value={progress.percent} label="Overall progress" />
        <div className="flex items-center justify-between text-sm"><span className="text-muted-foreground">Certificate</span><StatusBadge value={certStatus} /></div></CardContent></Card>

      <Card className="mt-6">
        <CardHeader><CardTitle>Recent notifications</CardTitle></CardHeader>
        <CardContent>
          {recent.length === 0 ? <p className="text-sm text-muted-foreground">Nothing yet.</p> : (
            <ul className="divide-y divide-border">
              {recent.map((n) => (<li key={n.id} className="py-3"><p className="text-sm font-medium">{n.title}</p><p className="text-sm text-muted-foreground">{n.body}</p></li>))}
            </ul>
          )}
        </CardContent>
      </Card>
      <ExpiredInternships applications={expiredApplications} />
    </>
  );
}

function ExpiredInternships({ applications }: { applications: Array<{ id: string; expiresAt: Date; program: { title: string; durationLabel: string }; domain: { name: string } }> }) {
  if (applications.length === 0) return null;
  return (
    <Card className="mt-6">
      <CardHeader><CardTitle>Expired internships</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        {applications.map((application) => (
          <div key={application.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3">
            <div>
              <p className="font-medium">{application.program.title}</p>
              <p className="text-sm text-muted-foreground">{application.domain.name} · {application.program.durationLabel}</p>
              <p className="text-sm text-destructive">Canceled after deadline: {formatDate(application.expiresAt)}</p>
            </div>
            <StatusBadge value="EXPIRED" />
          </div>
        ))}
        <p className="text-sm text-muted-foreground">These internships are closed. Apply again from the internship page to restart one.</p>
      </CardContent>
    </Card>
  );
}
