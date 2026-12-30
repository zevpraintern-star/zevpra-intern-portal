import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { PayloadTooLargeError } from "@/lib/api/errors";

/**
 * Student task/project evidence uploads are allowed; staff-only purposes remain
 * restricted. These tests exercise the route handler with the
 * session, guards, rate-limit, storage and job modules mocked out.
 */

const studentSession = { id: "sess_s", userId: "user_s", user: { id: "user_s", email: "s@test.dev", name: "Student", roles: [] } };
const adminSession = { id: "sess_a", userId: "user_a", user: { id: "user_a", email: "a@test.dev", name: "Admin", roles: [] } };

let activeStudent: typeof studentSession | null = studentSession;
let activeAdmin: typeof adminSession | null = null;
let staffPermissions: Set<string> = new Set(["settings.manage"]);

const saved: Array<{ purpose: string; ownerUserId: string | null }> = [];

vi.mock("@/lib/auth/session", () => ({
  getSession: async (kind: "STUDENT" | "ADMIN") => (kind === "STUDENT" ? activeStudent : activeAdmin),
}));

vi.mock("@/lib/auth/guards", () => ({
  loadStaffContext: async () => ({
    userId: "user_a",
    email: "a@test.dev",
    name: "Admin",
    sessionId: "sess_a",
    roles: ["SUPER_ADMIN"],
    permissions: staffPermissions,
    isSuperAdmin: false,
    primaryRole: "SUPER_ADMIN",
  }),
  can: (_staff: unknown, permission: string) => staffPermissions.has(permission),
}));

vi.mock("@/lib/redis/rate-limit", () => ({
  consumeRateLimit: async () => ({ allowed: true, limit: 20, remaining: 19, retryAfterSeconds: 0, usedFallback: true }),
  clientIpFromHeaders: (headers: Headers) => headers.get("x-real-ip") || "127.0.0.1",
  rateLimits: { upload: () => ({ name: "upload", identifier: "x", limit: 20, windowSeconds: 60 }) },
}));

vi.mock("@/lib/storage/storage-service", () => ({
  validateUpload: ({ originalName, sizeBytes, maxBytes }: { originalName: string; sizeBytes: number; maxBytes?: number }) => {
    if (maxBytes !== undefined && sizeBytes > maxBytes) throw new PayloadTooLargeError("Evidence files must be 5 KB or smaller.");
    const ext = originalName.slice(originalName.lastIndexOf(".")).toLowerCase();
    if (![".png", ".jpg", ".jpeg", ".webp", ".pdf"].includes(ext)) {
      throw new Error("Allowed file types: .png, .jpg, .jpeg, .webp, .pdf.");
    }
    return { extension: ext };
  },
  saveUpload: async (input: { purpose: string; ownerUserId: string | null }) => {
    saved.push({ purpose: input.purpose, ownerUserId: input.ownerUserId });
    return { id: "file_new", originalName: "a.png", sizeBytes: 100 };
  },
}));

vi.mock("@/server/services/audit", () => ({
  securityEvent: async () => undefined,
}));

vi.mock("@/server/jobs/queue", () => ({
  enqueueJob: async () => "job_1",
  kickJobs: () => undefined,
}));

const importPost = () => import("@/app/api/uploads/route").then((m) => m.POST);

/** A 1x1 PNG that sniffs correctly as image/png. */
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52]);

function buildRequest(purpose: string, size = PNG_BYTES.length): NextRequest {
  const form = new FormData();
  const bytes = new Uint8Array(size);
  bytes.set(PNG_BYTES);
  form.set("file", new File([bytes], "shot.png", { type: "image/png" }));
  form.set("purpose", purpose);
  return new NextRequest("http://localhost:3000/api/uploads", {
    method: "POST",
    headers: {
      "sec-fetch-site": "same-origin",
      host: "localhost:3000",
      origin: "http://localhost:3000",
    },
    body: form,
  });
}

describe("upload purpose restriction", () => {
  beforeEach(() => {
    saved.length = 0;
    activeStudent = studentSession;
    activeAdmin = null;
    staffPermissions = new Set(["settings.manage"]);
  });


  it("allows a student to upload task evidence", async () => {
    const POST = await importPost();
    const res = await POST(buildRequest("TASK_SUBMISSION"), {} as never);
    expect(res.status).toBe(201);
    expect(saved).toEqual([{ purpose: "TASK_SUBMISSION", ownerUserId: "user_s" }]);
  });

  it("allows project evidence and rejects unrelated student purposes", async () => {
    const POST = await importPost();
    const project = await POST(buildRequest("PROJECT_FILE"), {} as never);
    expect(project.status).toBe(201);
    for (const purpose of ["RESUME", "PROJECT_SCREENSHOT", "AVATAR", "CERTIFICATE_TEMPLATE", "PAYMENT_SCREENSHOT"]) {
      const res = await POST(buildRequest(purpose), {} as never);
      expect(res.status, purpose).toBe(400);
      const body = await res.json();
      expect(body.error.code).toBe("VALIDATION_FAILED");
    }
    expect(saved).toEqual([{ purpose: "PROJECT_FILE", ownerUserId: "user_s" }]);
  });

  it("rejects evidence files larger than 5 KB", async () => {
    const POST = await importPost();
    const res = await POST(buildRequest("TASK_SUBMISSION", 5 * 1024 + 1), {} as never);
    expect(res.status).toBe(413);
    expect(saved).toEqual([]);
  });

  it("rejects an unknown purpose string", async () => {
    const POST = await importPost();
    const res = await POST(buildRequest("ANYTHING_ELSE"), {} as never);
    expect(res.status).toBe(400);
    expect(saved).toEqual([]);
  });

  it("requires authentication for a student upload", async () => {
    activeStudent = null;
    const POST = await importPost();
    const res = await POST(buildRequest("TASK_SUBMISSION"), {} as never);
    expect(res.status).toBe(401);
    expect(saved).toEqual([]);
  });

});
