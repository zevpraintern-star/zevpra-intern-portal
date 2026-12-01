"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, Loader2, ShieldCheck } from "lucide-react";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function StaffInvitationForm({ token }: { token: string }) {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [complete, setComplete] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (password !== confirmation) {
      setError("The passwords do not match.");
      return;
    }
    setBusy(true);
    try {
      const response = await fetch("/api/auth/staff-invitation/accept", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password }),
      });
      const body = await response.json();
      if (!response.ok || !body.success) throw new Error(body.error?.message ?? "Could not set up your account.");
      setComplete(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not set up your account.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="container-page flex min-h-[calc(100vh-12rem)] items-center justify-center py-12">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>{complete ? "Your mentor account is ready" : "Set up your mentor account"}</CardTitle>
          <CardDescription>
            {complete
              ? "Your password has been saved. Sign in with your email and password; we will email a one-time code to finish signing in."
              : "Choose a strong password to activate your mentor account. This invitation link can only be used once."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {error ? <div className="mb-4"><Alert variant="destructive" title="Could not set up account">{error}</Alert></div> : null}
          {complete ? (
            <Button className="w-full" onClick={() => router.push("/admin/login")}>
              <CheckCircle2 className="mr-2 size-4" /> Continue to staff sign in
            </Button>
          ) : (
            <form onSubmit={submit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="new-password">Create password</Label>
                <Input id="new-password" type="password" autoComplete="new-password" minLength={12} maxLength={128} required value={password} onChange={(event) => setPassword(event.target.value)} />
                <p className="text-xs text-muted-foreground">At least 12 characters, including uppercase, lowercase, and a number.</p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="confirm-password">Confirm password</Label>
                <Input id="confirm-password" type="password" autoComplete="new-password" minLength={12} maxLength={128} required value={confirmation} onChange={(event) => setConfirmation(event.target.value)} />
              </div>
              <Button className="w-full" type="submit" disabled={busy || !token}>
                {busy ? <Loader2 className="mr-2 size-4 animate-spin" /> : <ShieldCheck className="mr-2 size-4" />}
                {busy ? "Setting up account…" : "Activate mentor account"}
              </Button>
              {!token ? <p className="text-sm text-destructive">The invitation link is missing its token. Ask your administrator to send a new invitation.</p> : null}
            </form>
          )}
          {complete ? <p className="mt-4 text-center text-sm"><Link className="text-primary hover:underline" href="/admin/login">Open staff sign in</Link></p> : null}
        </CardContent>
      </Card>
    </div>
  );
}
