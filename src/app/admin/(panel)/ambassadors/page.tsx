import { Flash } from "@/components/dashboard/flash";
import { ActionForm, SubmitButton } from "@/components/forms/action-form";
import { TextField } from "@/components/forms/fields";
import { EmptyState, PageHeader, Table, Td, Th } from "@/components/dashboard/primitives";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { requireStaffPage } from "@/lib/auth/guards";
import { formatDate } from "@/lib/utils/format";
import { completeAmbassadorAction, directAppointAmbassadorAction, reviewAmbassadorAction } from "@/app/admin/actions";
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
      {staff.isSuperAdmin ? <ActionForm action={directAppointAmbassadorAction} className="mb-6 max-w-xl"><div className="rounded-xl border border-border bg-card p-5"><p className="mb-3 font-medium">Direct super-admin appointment</p><p className="mb-4 text-sm text-muted-foreground">Enter a registered student email to appoint them immediately. They will receive the offer letter, ambassador letter, terms and regulations PDF.</p><TextField label="Student email" name="email" type="email" required placeholder="student@example.com" /><SubmitButton>Appoint and send PDF</SubmitButton></div></ActionForm> : null}
      {rows.length === 0 ? <EmptyState title="No ambassador applications" /> : (
        <Table label="Campus ambassador applications"><thead><tr><Th>Student</Th><Th>Certificates</Th><Th>Status</Th><Th>Term</Th><Th>Actions</Th></tr></thead><tbody>
          {rows.map((row) => {
            const canComplete = row.status === "APPROVED" && Boolean(row.endDate && row.endDate <= new Date());
            return <tr key={row.id}><Td><p className="font-medium">{row.student.studentProfile?.fullName ?? row.student.name ?? "Student"}</p><p className="text-xs text-muted-foreground">{row.student.email}</p><p className="text-xs text-muted-foreground">{row.student.studentProfile?.college ?? ""}</p></Td><Td>5+</Td><Td><StatusBadge value={row.status} />{row.rejectionReason ? <p className="mt-1 text-xs text-destructive">{row.rejectionReason}</p> : null}</Td><Td>{row.startDate ? `${formatDate(row.startDate)} – ${formatDate(row.endDate)}` : "Not started"}</Td><Td className="space-y-2">{row.status === "PENDING" ? <><ActionForm action={reviewAmbassadorAction}><input type="hidden" name="applicationId" value={row.id} /><input type="hidden" name="decision" value="APPROVED" /><SubmitButton size="sm" className="w-full">Accept and send offer</SubmitButton></ActionForm><ActionForm action={reviewAmbassadorAction}><input type="hidden" name="applicationId" value={row.id} /><input type="hidden" name="decision" value="REJECTED" /><TextField label="Reason" name="reason" required /><SubmitButton size="sm" variant="outline" className="w-full">Reject</SubmitButton></ActionForm></> : null}{canComplete ? <ActionForm action={completeAmbassadorAction}><input type="hidden" name="applicationId" value={row.id} /><SubmitButton size="sm" variant="outline" className="w-full">Complete and issue certificate</SubmitButton></ActionForm> : null}{row.certificate ? <p className="text-xs text-muted-foreground">Certificate: {row.certificate.certificateId}</p> : null}</Td></tr>;
          })}
        </tbody></Table>
      )}
    </>
  );
}
