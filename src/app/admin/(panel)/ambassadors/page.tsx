import { Flash } from "@/components/dashboard/flash";
import { ActionForm, SubmitButton } from "@/components/forms/action-form";
import { TextField } from "@/components/forms/fields";
import { EmptyState, PageHeader, Table, Td, Th } from "@/components/dashboard/primitives";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { requireStaffPage } from "@/lib/auth/guards";
import { formatDate } from "@/lib/utils/format";
import { completeAmbassadorAction, directAppointAmbassadorAction, removeAmbassadorAction, reviewAmbassadorAction, setAmbassadorStatusAction } from "@/app/admin/actions";
import { listAmbassadorApplications } from "@/server/services/ambassadors";

export default async function AmbassadorsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const staff = await requireStaffPage("students.manage");
  const sp = await searchParams;
  const flash = typeof sp.flash === "string" ? sp.flash : undefined;
  const rows = await listAmbassadorApplications();

  return (
    <>
      <Flash flash={flash} />
      <PageHeader title="Campus ambassadors" description="Review eligible student applications and issue appreciation certificates after the two-month term." />
      <ActionForm action={directAppointAmbassadorAction} className="mb-6 max-w-xl">
        <div className="rounded-xl border border-border bg-card p-5">
          <p className="mb-3 font-medium">Direct appointment</p>
          <p className="mb-4 text-sm text-muted-foreground">Enter a registered student email. Normal appointments require five generated internship certificates. A superadmin may explicitly override that requirement.</p>
          <TextField label="Student email" name="email" type="email" required placeholder="student@example.com" />
          {staff.isSuperAdmin ? <label className="mb-4 flex items-start gap-2 text-sm"><input type="checkbox" name="bypassEligibility" value="true" className="mt-1" /><span>Superadmin override: appoint before five certificates</span></label> : null}
          <SubmitButton>Appoint and send PDF</SubmitButton>
        </div>
      </ActionForm>
      {rows.length === 0 ? <EmptyState title="No ambassador applications" /> : (
        <Table label="Campus ambassador applications">
          <thead><tr><Th>Student</Th><Th>Referrals</Th><Th>Certificates</Th><Th>Status</Th><Th>Term</Th><Th>Actions</Th></tr></thead>
          <tbody>
            {rows.map((row) => {
              const canComplete = row.status === "APPROVED" && Boolean(row.endDate && row.endDate <= new Date());
              return (
                <tr key={row.id}>
                  <Td><p className="font-medium">{row.student.studentProfile?.fullName ?? row.student.name ?? "Student"}</p><p className="text-xs text-muted-foreground">{row.student.email}</p><p className="text-xs text-muted-foreground">{row.student.studentProfile?.college ?? ""}</p></Td>
                  <Td><details><summary className="cursor-pointer text-primary">{row.referrals.length} student{row.referrals.length === 1 ? "" : "s"}</summary><div className="mt-2 space-y-2 text-xs">{row.referrals.map((ref) => <div key={ref.id} className="border-l-2 pl-2"><p className="font-medium">{ref.referred.studentProfile?.fullName ?? ref.referred.name ?? "Student"}</p><p>{ref.referred.email} · {ref.referred.phone ?? ref.referred.studentProfile?.mobile ?? "No phone"}</p><p>{ref.referred.studentProfile?.preferredDomain?.name ?? "No domain"} · {ref.referred.applications.length} internships</p></div>)}</div></details></Td>
                  <Td>5+</Td>
                  <Td><StatusBadge value={row.status} />{row.rejectionReason ? <p className="mt-1 text-xs text-destructive">{row.rejectionReason}</p> : null}</Td>
                  <Td>{row.startDate ? `${formatDate(row.startDate)} – ${formatDate(row.endDate)}` : "Not started"}</Td>
                  <Td className="space-y-2">
                    {row.status === "PENDING" ? <><ActionForm action={reviewAmbassadorAction}><input type="hidden" name="applicationId" value={row.id} /><input type="hidden" name="decision" value="APPROVED" /><SubmitButton size="sm" className="w-full">Accept and send offer</SubmitButton></ActionForm><ActionForm action={reviewAmbassadorAction}><input type="hidden" name="applicationId" value={row.id} /><input type="hidden" name="decision" value="REJECTED" /><TextField label="Reason" name="reason" required /><SubmitButton size="sm" variant="outline" className="w-full">Reject</SubmitButton></ActionForm></> : null}
                    {canComplete ? <ActionForm action={completeAmbassadorAction}><input type="hidden" name="applicationId" value={row.id} /><SubmitButton size="sm" variant="outline" className="w-full">Complete and issue certificate</SubmitButton></ActionForm> : null}
                    {row.status === "APPROVED" ? <ActionForm action={setAmbassadorStatusAction}><input type="hidden" name="applicationId" value={row.id} /><input type="hidden" name="status" value="SUSPENDED" /><SubmitButton size="sm" variant="destructive" className="w-full">Suspend ambassador</SubmitButton></ActionForm> : row.status === "SUSPENDED" ? <ActionForm action={setAmbassadorStatusAction}><input type="hidden" name="applicationId" value={row.id} /><input type="hidden" name="status" value="APPROVED" /><SubmitButton size="sm" variant="outline" className="w-full">Reactivate ambassador</SubmitButton></ActionForm> : null}
                    {row.certificate ? <p className="text-xs text-muted-foreground">Certificate: {row.certificate.certificateId}</p> : null}
                    {staff.isSuperAdmin ? <details><summary className="cursor-pointer text-xs text-destructive">Permanently remove</summary><div className="mt-2 rounded border border-destructive/40 p-2 text-xs"><p className="mb-2">Removes this ambassador programme, appreciation certificate, and referral records. The student account stays intact.</p><ActionForm action={removeAmbassadorAction}><input type="hidden" name="applicationId" value={row.id} /><input type="hidden" name="confirmation" value="DELETE" /><SubmitButton size="sm" variant="destructive" className="w-full">Confirm permanent removal</SubmitButton></ActionForm></div></details> : null}
                  </Td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      )}
    </>
  );
}
