import { z } from "zod";

export const staffInvitationAcceptSchema = z.object({
  token: z.string().min(32).max(256),
  password: z.string().min(12, "Use at least 12 characters.").max(128)
    .regex(/[a-z]/, "Add a lowercase letter.")
    .regex(/[A-Z]/, "Add an uppercase letter.")
    .regex(/\d/, "Add a number."),
});
