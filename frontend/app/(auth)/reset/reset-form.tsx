"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { OtpInput } from "@/components/auth/otp-input";
import { PasswordInput } from "@/components/auth/password-input";
import { SubmitButton } from "@/components/auth/submit-button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api, ApiError, errorText, fieldErrors } from "@/lib/client-api";

export function ResetForm() {
  const router = useRouter();
  const [email, setEmail] = useState(useSearchParams().get("email") ?? "");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [shake, setShake] = useState(0);
  const [pending, setPending] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (password.length < 8) return setErrors({ password: "Use at least 8 characters." });
    setPending(true);
    setErrors({});
    try {
      await api("/auth/reset", { method: "POST", body: { email, code, password } });
      router.replace("/login?reason=reset");
    } catch (err) {
      if (err instanceof ApiError && err.code?.startsWith("otp_")) {
        setErrors({ code: err.message });
        setCode("");
        setShake((s) => s + 1);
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
        <Field data-invalid={!!errors.email || undefined}>
          <FieldLabel htmlFor="email">University email</FieldLabel>
          <Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          <FieldError>{errors.email}</FieldError>
        </Field>
        <Field data-invalid={!!errors.code || undefined}>
          <FieldLabel>Code from the email</FieldLabel>
          <OtpInput value={code} onChange={setCode} invalid={!!errors.code} shake={shake} disabled={pending} />
          <FieldError className="text-center">{errors.code}</FieldError>
        </Field>
        <Field data-invalid={!!errors.password || undefined}>
          <FieldLabel htmlFor="password">New password</FieldLabel>
          <PasswordInput
            id="password"
            autoComplete="new-password"
            required
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-invalid={!!errors.password || undefined}
          />
          <FieldDescription>At least 8 characters.</FieldDescription>
          <FieldError>{errors.password}</FieldError>
        </Field>
        <SubmitButton pending={pending} pendingText="Saving…" disabled={!email || code.length !== 6 || !password}>
          Set new password
        </SubmitButton>
      </FieldGroup>
    </form>
  );
}
