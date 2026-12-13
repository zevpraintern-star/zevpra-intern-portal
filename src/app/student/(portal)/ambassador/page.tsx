import { Flash } from "@/components/dashboard/flash";
import { PageHeader } from "@/components/dashboard/primitives";
import { ActionForm, SubmitButton } from "@/components/forms/action-form";
import { TextArea } from "@/components/forms/fields";
import { Alert } from "@/components/ui/alert";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requireStudentPage } from "@/lib/auth/guards";
import { formatDate } from "@/lib/utils/format";
import { applyAmbassadorAction } from "@/app/student/actions";
import { getAmbassadorStatus, AMBASSADOR_MIN_CERTIFICATES, AMBASSADOR_MONTHS } from "@/server/services/ambassadors";
import { getBranding } from "@/lib/config/branding";

export default async function AmbassadorPage({ searchParams }: { searchParams: Promise<{ flash?: string }> }) {
  const student = await requireStudentPage();
  const { flash } = await searchParams;
  const status = await getAmbassadorStatus(student.userId);
  const application = status.application;

  return (
    <>
      <PageHeader title="Campus ambassador" description="A voluntary two-month student programme for eligible learners and students directly approved by a super administrator." />
      <Flash flash={flash} />
      <div className="grid gap-5 lg:grid-cols-[1.1fr_.9fr]">
        <Card>
          <CardHeader><CardTitle>Your eligibility</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm">You have <strong>{status.certificateCount}</strong> generated internship certificate{status.certificateCount === 1 ? "" : "s"}. {status.directlyApproved ? <><strong>Your ambassador programme has been approved by an administrator.</strong> You can access it without completing five certificates.</> : <>Eligibility starts at <strong>{AMBASSADOR_MIN_CERTIFICATES}</strong> certificates.</>}</p>
            {application ? (
              <Alert variant={application.status === "REJECTED" ? "warning" : "info"}>
                Application status: <strong>{application.status.toLowerCase()}</strong>.
                {application.startDate ? ` Term: ${formatDate(application.startDate)} to ${formatDate(application.endDate)}.` : null}
                {application.certificate ? ` Certificate of appreciation: ${application.certificate.certificateId}.` : null}
                {application.rejectionReason ? ` Reason: ${application.rejectionReason}` : null}
              </Alert>
            ) : null}
            {application?.status === "APPROVED" && application.referralCode ? <div className="rounded-lg border border-primary/30 bg-primary/5 p-4 text-sm"><p className="font-medium">Your referral link</p><p className="mt-1 break-all font-mono text-xs">{`${getBranding().appUrl}/register?ref=${application.referralCode}`}</p><p className="mt-2 text-muted-foreground">Share this link. Registered students will appear below and their phone, email, domain, and internship progress will be visible to you.</p></div> : null}
            {application?.referrals?.length ? <div><p className="mb-2 font-medium">Students referred ({application.referrals.length})</p><div className="space-y-2">{application.referrals.map((ref) => <div key={ref.id} className="rounded-lg border p-3 text-sm"><p className="font-medium">{ref.referred.studentProfile?.fullName ?? ref.referred.name ?? "Student"}</p><p className="text-muted-foreground">{ref.referred.email} · {ref.referred.phone ?? ref.referred.studentProfile?.mobile ?? "No phone"}</p><p className="text-muted-foreground">Domain: {ref.referred.studentProfile?.preferredDomain?.name ?? "Not selected"}</p><p className="text-muted-foreground">Internships: {ref.referred.applications.length} · Active: {ref.referred.applications.filter((a) => a.status === "APPROVED" && a.completionStatus !== "COMPLETED").length} · Completed: {ref.referred.applications.filter((a) => a.completionStatus === "COMPLETED").length}</p></div>)}</div></div> : null}
            {!status.eligible ? <Alert variant="info">Complete and receive certificates for {AMBASSADOR_MIN_CERTIFICATES - status.certificateCount} more internship{AMBASSADOR_MIN_CERTIFICATES - status.certificateCount === 1 ? "" : "s"} to unlock the application.</Alert> : null}
            {status.eligible && (!application || application.status === "REJECTED") ? (
              <ActionForm action={applyAmbassadorAction}>
                <TextArea label="Why would you like to become a campus ambassador? (optional)" name="motivation" rows={4} maxLength={2000} />
                <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="termsAccepted" required className="mt-1" /> <span>I understand and accept the free, voluntary two-month ambassador terms and regulations below.</span></label>
                <SubmitButton>Apply for campus ambassador</SubmitButton>
              </ActionForm>
            ) : null}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Terms and regulations</CardTitle></CardHeader>
          <CardContent className="space-y-3 text-sm text-muted-foreground">
            <p>The programme lasts up to {AMBASSADOR_MONTHS} months after admin acceptance and is subject to admin confirmation.</p>
            <p>It is free and voluntary. It is not employment, a paid role, a government programme, a university credential, or a promise of placement, stipend, earnings or a job.</p>
            <p>Zevpra Intern does not claim government, university, UGC or AICTE approval for its internships, certificates or ambassador programme.</p>
            <p>Ambassadors may share approved public website information and guide interested students. Do not collect money, passwords, OTPs or private documents, and do not make unsupported claims.</p>
            <p>Respect privacy, intellectual property, anti-spam rules and applicable law. Misconduct, fraud, harassment, false claims or misuse of the website may end participation.</p>
            <p>After the full term is completed and confirmed by an admin, the student receives a certificate of appreciation for the completed months.</p>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
