"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { PasswordInput } from "@/components/auth/password-input";
import { SubmitButton } from "@/components/auth/submit-button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api, ApiError, errorText, fieldErrors, safeNext, type Me } from "@/lib/client-api";

export function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get("next"));
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  const [suspended, setSuspended] = useState<string | null>(
    params.get("reason") === "suspended" ? "Your account is suspended." : null,
  );

  useEffect(() => {
    if (params.get("reason") === "reset") toast.success("Password changed. Log in again.");
  }, [params]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setErrors({});
    try {
      const me = await api<Me>("/auth/login", { method: "POST", body: { email, password } });
      toast.success(`Welcome back, ${me.name.split(" ")[0]}.`);
      // Admins have their own app; members go where they were headed (Discover by default).
      router.replace(me.role === "admin" && !next.startsWith("/admin") ? "/admin" : next);
    } catch (err) {
      if (err instanceof ApiError && err.code === "email_unverified") {
        // Send a fresh code and finish verification.
        await api("/auth/resend-otp", { method: "POST", body: { email } }).catch(() => undefined);
        toast.info("Verify your email. We sent a code.");
        router.push(`/verify?email=${encodeURIComponent(email.trim().toLowerCase())}`);
      } else if (err instanceof ApiError && err.code === "suspended") {
        setSuspended(err.message);
      } else if (err instanceof ApiError && err.code === "bad_credentials") {
        setErrors({ password: err.message });
      } else {
        setErrors(fieldErrors(err));
        toast.error(errorText(err, { highlighted: true }));
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate>
      <FieldGroup>
        {suspended && (
          <Alert variant="destructive">
            <AlertTitle>Account suspended</AlertTitle>
            <AlertDescription>{suspended} Think it&apos;s a mistake? Contact the OnlyYou team.</AlertDescription>
          </Alert>
        )}
        <Field data-invalid={!!errors.email || undefined}>
          <FieldLabel htmlFor="email">University email</FieldLabel>
          <Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          <FieldError>{errors.email}</FieldError>
        </Field>
        <Field data-invalid={!!errors.password || undefined}>
          <div className="flex items-center justify-between">
            <FieldLabel htmlFor="password">Password</FieldLabel>
            <Link href="/forgot" className="text-sm text-muted-foreground underline-offset-4 hover:text-primary hover:underline">
              Forgot it?
            </Link>
          </div>
          <PasswordInput
            id="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-invalid={!!errors.password || undefined}
          />
          <FieldError>{errors.password}</FieldError>
        </Field>
        <SubmitButton pending={pending} pendingText="Logging in…" disabled={!email || !password}>
          Log in
        </SubmitButton>
      </FieldGroup>
    </form>
  );
}
