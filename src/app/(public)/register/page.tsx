"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, CheckCircle2, Loader2, Mail, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert } from "@/components/ui/alert";
import { COUNTRY_CODES } from "@/lib/config/constants";
import { OtpCodeInput } from "@/components/auth/otp-code-input";

export default function RegisterPage() {
  const router = useRouter();
  const [step, setStep] = useState<"otp" | "form">("otp");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const emailEditVersion = useRef(0);
  const [countryCode, setCountryCode] = useState<string>("+91");
  const [domains, setDomains] = useState<Array<{ id: string; name: string }>>([]);
  const [domainsLoading, setDomainsLoading] = useState(true);
  const [domainsError, setDomainsError] = useState<string | null>(null);

  const [formData, setFormData] = useState({
    fullName: "",
    mobile: "",
    college: "",
    degree: "B.Tech",
    branch: "Computer Science",
    yearOfStudy: 3,
    graduationYear: 2026,
    preferredDomainId: "",
    termsAccepted: false,
    privacyAccepted: false,
  });
  const [referralCode, setReferralCode] = useState("");
  useEffect(() => { setReferralCode(new URLSearchParams(window.location.search).get("ref") ?? ""); }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/domains")
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.error?.message || "Could not load internship domains.");
        if (!cancelled) setDomains(data.data);
      })
      .catch((err) => {
        if (!cancelled) setDomainsError(err instanceof Error ? err.message : "Could not load internship domains.");
      })
      .finally(() => {
        if (!cancelled) setDomainsLoading(false);
      });
    return () => { cancelled = true; };
  }, []);

  const handleRequestOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const submittedEditVersion = emailEditVersion.current;
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/otp/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, purpose: "STUDENT_REGISTER" }),
      });
      const data = await res.json();
      if (submittedEditVersion !== emailEditVersion.current) return;
      if (!data.success) {
        const emailError = data.error?.details?.find((detail: { field: string }) => detail.field === "email")?.message;
        throw new Error(emailError || data.error?.message || "Failed to send code.");
      }
      setInfo(data.data.message);
      setOtpSent(true);
    } catch (err: any) {
      if (submittedEditVersion === emailEditVersion.current) setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (enteredCode: string = code) => {
    if (loading) return;
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/otp/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, code: enteredCode, purpose: "STUDENT_REGISTER" }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error?.message || "Invalid code.");
      setStep("form");
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const payload = {
        ...formData,
        referralCode,
        email,
        mobile: `${countryCode}${formData.mobile}`,
        country: COUNTRY_CODES.find((c) => c.dial === countryCode)?.label ?? "India",
        yearOfStudy: Number(formData.yearOfStudy),
        graduationYear: Number(formData.graduationYear),
      };
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!data.success) {
        // Surface the specific field errors (e.g. "Enter a valid 10 digit Indian mobile number.")
        // instead of the generic "Please check your input." envelope message.
        const details = data.error?.details as Array<{ field: string; message: string }> | undefined;
        const specific = details?.length ? details.map((d) => d.message).join(" ") : null;
        throw new Error(specific || data.error?.message || "Registration failed.");
      }
      router.push("/student/dashboard");
      router.refresh();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="container-page flex min-h-[calc(100vh-16rem)] items-center justify-center py-12">
      <Card className="w-full max-w-xl">
        <CardHeader className="space-y-1 text-center">
          <CardTitle className="text-2xl font-bold">Register for Free Internship</CardTitle>
          <CardDescription>
            {step === "otp"
              ? "Verify your student email address to get started"
              : "Complete your profile details"}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {error && <div className="mb-4"><Alert variant="destructive" title="Error">{error}</Alert></div>}
          {info && !error && <div className="mb-4"><Alert variant="info" title="Verification Code">{info}</Alert></div>}

          {step === "otp" ? (
            <div className="space-y-4">
              {!otpSent ? (
                <form onSubmit={handleRequestOtp} className="space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="email">Email Address</Label>
                    <div className="relative">
                      <Mail className="absolute left-3 top-2.5 size-5 text-muted-foreground" />
                      <Input
                        id="email"
                        type="email"
                        placeholder="student@college.edu"
                        className="pl-10"
                        required
                        value={email}
                        onChange={(e) => {
                          emailEditVersion.current += 1;
                          setEmail(e.target.value);
                          setError(null);
                          setInfo(null);
                        }}
                      />
                    </div>
                  </div>
                  <Button type="submit" className="w-full" disabled={loading}>
                    {loading ? <Loader2 className="mr-2 size-4 animate-spin" /> : <ArrowRight className="mr-2 size-4" />}
                    Send Verification Code
                  </Button>
                </form>
              ) : (
                <form onSubmit={(event) => { event.preventDefault(); if (code.length === 6) void handleVerifyOtp(code); }} className="space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="code">Enter 6-digit Code sent to {email}</Label>
                    <OtpCodeInput
                      id="code"
                      value={code}
                      onChange={setCode}
                      onComplete={handleVerifyOtp}
                      disabled={loading}
                      autoFocus
                      status={loading ? "Verifying email…" : "Enter the 6 digits. It verifies automatically."}
                    />
                  </div>
                  <Button type="submit" className="w-full" disabled={loading || code.length !== 6}>
                    {loading ? <Loader2 className="mr-2 size-4 animate-spin" /> : <CheckCircle2 className="mr-2 size-4" />}
                    Verify & Continue
                  </Button>
                </form>
              )}
            </div>
          ) : (
            <form onSubmit={handleRegister} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="fullName">Full Name</Label>
                  <Input
                    id="fullName"
                    required
                    value={formData.fullName}
                    onChange={(e) => setFormData({ ...formData, fullName: e.target.value })}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="mobile">Mobile Number</Label>
                  <div className="flex">
  <select
    aria-label="Country code"
    className="h-10 w-24 shrink-0 rounded-l-md rounded-r-none border border-input border-r-0 bg-background pl-2 pr-1 text-sm focus:outline-none"
    value={countryCode}
    onChange={(e) => setCountryCode(e.target.value)}
  >
    {COUNTRY_CODES.map((c) => (
      <option key={c.dial} value={c.dial}>
        {c.dial} {c.short}
      </option>
    ))}
  </select>
  <Input
    id="mobile"
    type="tel"
    inputMode="numeric"
    maxLength={10}
    placeholder="9876543210"
    required
    className="min-w-0 flex-1 rounded-l-none"
    value={formData.mobile}
    onChange={(e) => setFormData({ ...formData, mobile: e.target.value.replace(/\D/g, "").slice(0, 10) })}
  />
</div>
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="college">College / Institution</Label>
                  <Input
                    id="college"
                    required
                    value={formData.college}
                    onChange={(e) => setFormData({ ...formData, college: e.target.value })}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="degree">Degree</Label>
                  <Input
                    id="degree"
                    required
                    value={formData.degree}
                    onChange={(e) => setFormData({ ...formData, degree: e.target.value })}
                  />
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="branch">Branch / Specialization</Label>
                  <Input
                    id="branch"
                    required
                    value={formData.branch}
                    onChange={(e) => setFormData({ ...formData, branch: e.target.value })}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="graduationYear">Graduation Year</Label>
                  <Input
                    id="graduationYear"
                    type="number"
                    min={2025}
                    max={2034}
                    required
                    value={formData.graduationYear}
                    onChange={(e) => setFormData({ ...formData, graduationYear: Number(e.target.value) })}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="preferredDomainId">Internship domain</Label>
                <select
                  id="preferredDomainId"
                  required
                  disabled={domainsLoading || domains.length === 0}
                  value={formData.preferredDomainId}
                  onChange={(e) => setFormData({ ...formData, preferredDomainId: e.target.value })}
                  className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <option value="">{domainsLoading ? "Loading domains…" : "Choose your internship domain"}</option>
                  {domains.map((domain) => <option key={domain.id} value={domain.id}>{domain.name}</option>)}
                </select>
                {domainsError ? <p className="text-sm text-destructive">{domainsError} Refresh the page to try again.</p> : null}
                {domains.length === 0 && !domainsLoading && !domainsError ? <p className="text-sm text-destructive">No active internship domains are available right now.</p> : null}
                <p className="text-xs text-muted-foreground">We’ll show you published internships for this domain after registration.</p>
              </div>

              <div className="space-y-2 pt-2">
                <label className="flex items-start gap-2 text-sm text-muted-foreground cursor-pointer">
                  <input
                    type="checkbox"
                    className="mt-1 rounded border-border"
                    required
                    checked={formData.termsAccepted}
                    onChange={(e) => setFormData({ ...formData, termsAccepted: e.target.checked })}
                  />
                  <span>
                    I accept the <Link href="/terms-and-conditions" target="_blank" className="text-primary hover:underline">Terms & Conditions</Link>
                  </span>
                </label>
                <label className="flex items-start gap-2 text-sm text-muted-foreground cursor-pointer">
                  <input
                    type="checkbox"
                    className="mt-1 rounded border-border"
                    required
                    checked={formData.privacyAccepted}
                    onChange={(e) => setFormData({ ...formData, privacyAccepted: e.target.checked })}
                  />
                  <span>
                    I accept the <Link href="/privacy-policy" target="_blank" className="text-primary hover:underline">Privacy Policy</Link>
                  </span>
                </label>
              </div>

              <Button type="submit" className="w-full mt-4" disabled={loading}>
                {loading ? <Loader2 className="mr-2 size-4 animate-spin" /> : <ShieldCheck className="mr-2 size-4" />}
                Complete Registration
              </Button>
            </form>
          )}
        </CardContent>
        <CardFooter className="flex flex-col border-t border-border pt-4 text-center text-sm text-muted-foreground">
          <p>
            Already have an account? <Link href="/login" className="text-primary hover:underline font-medium">Sign In</Link>
          </p>
        </CardFooter>
      </Card>
    </div>
  );
}
