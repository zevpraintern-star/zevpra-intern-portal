import { ConflictError, ValidationError } from "@/lib/api/errors";
import { getBranding } from "@/lib/config/branding";
import { getPrisma } from "@/lib/db/prisma";
import { sendEmailNow } from "@/lib/email/email-service";
import { hashPassword, randomToken, sha256Hex } from "@/lib/security/crypto";

const INVITATION_TTL_HOURS = 48;

/** Issues a single-use, 48-hour account setup link and emails it to the staff member. */
export async function issueStaffInvitation(user: { id: string; email: string; name: string | null }) {
  const token = randomToken();
  const tokenHash = sha256Hex(token);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + INVITATION_TTL_HOURS * 60 * 60 * 1000);
  const prisma = getPrisma();

  await prisma.$transaction(async (tx) => {
    await tx.staffInvitation.updateMany({
      where: { userId: user.id, acceptedAt: null, revokedAt: null },
      data: { revokedAt: now },
    });
    await tx.staffInvitation.create({ data: { userId: user.id, tokenHash, expiresAt } });
  });

  const branding = getBranding();
  const actionUrl = `${branding.appUrl}/staff/accept-invitation?token=${encodeURIComponent(token)}`;
  const result = await sendEmailNow({
    to: user.email,
    userId: user.id,
    templateKey: "staff_invitation",
    variables: {
      recipientName: user.name ?? "there",
      roleTitle: "Mentor",
      emailAddress: user.email,
      expiryHours: INVITATION_TTL_HOURS,
      actionUrl,
      loginUrl: `${branding.appUrl}/mentor/login`,
      websiteUrl: branding.appUrl,
    },
  });

  return { delivered: result.delivered, expiresAt };
}

/** Validates and consumes an invitation while atomically setting its account password. */
export async function acceptStaffInvitation(token: string, password: string): Promise<void> {
  const prisma = getPrisma();
  const invitation = await prisma.staffInvitation.findUnique({
    where: { tokenHash: sha256Hex(token) },
    include: { user: { select: { id: true, status: true, passwordHash: true, roles: { select: { role: { select: { key: true } } } } } } },
  });
  const now = new Date();
  if (
    !invitation || invitation.acceptedAt || invitation.revokedAt || invitation.expiresAt <= now ||
    invitation.user.status !== "ACTIVE" || invitation.user.passwordHash ||
    !invitation.user.roles.some(({ role }) => role.key === "MENTOR")
  ) {
    throw new ValidationError("This invitation is invalid or has expired. Ask your administrator to send a new one.");
  }

  const passwordHash = await hashPassword(password);
  await prisma.$transaction(async (tx) => {
    const claimed = await tx.staffInvitation.updateMany({
      where: { id: invitation.id, acceptedAt: null, revokedAt: null, expiresAt: { gt: now } },
      data: { acceptedAt: now },
    });
    if (claimed.count !== 1) {
      throw new ConflictError("This invitation has already been used or has expired. Ask your administrator to send a new one.");
    }

    const updated = await tx.user.updateMany({
      where: {
        id: invitation.userId,
        status: "ACTIVE",
        passwordHash: null,
        roles: { some: { role: { key: "MENTOR" } } },
      },
      data: { passwordHash, emailVerifiedAt: now, failedLoginCount: 0, lockedUntil: null },
    });
    if (updated.count !== 1) {
      throw new ConflictError("This invitation can no longer be used. Ask your administrator to send a new one.");
    }
  });
}
