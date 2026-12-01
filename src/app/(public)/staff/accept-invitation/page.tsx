import { StaffInvitationForm } from "@/components/auth/staff-invitation-form";

export default async function AcceptStaffInvitationPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token } = await searchParams;
  return <StaffInvitationForm token={token ?? ""} />;
}
