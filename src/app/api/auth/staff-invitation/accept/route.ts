import { RateLimitError } from "@/lib/api/errors";
import { route } from "@/lib/api/handler";
import { apiSuccess } from "@/lib/api/response";
import { consumeRateLimit, rateLimits } from "@/lib/redis/rate-limit";
import { staffInvitationAcceptSchema } from "@/lib/validation/staff-invitation";
import { acceptStaffInvitation } from "@/server/services/staff-invitations";

export const POST = route(async (req, _ctx, meta) => {
  const limit = await consumeRateLimit(rateLimits.adminLogin(`staff-invitation:${meta.ipAddress}`));
  if (!limit.allowed) throw new RateLimitError("Too many setup attempts. Please try again later.", limit.retryAfterSeconds);
  const input = staffInvitationAcceptSchema.parse(await req.json());
  await acceptStaffInvitation(input.token, input.password);
  return apiSuccess({ message: "Your mentor account is ready. Sign in to continue." });
});
