"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { SubmitButton } from "@/components/auth/submit-button";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api, errorText, fieldErrors } from "@/lib/client-api";

export function ForgotForm() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setError("");
    try {
      const res = await api<{ message: string }>("/auth/forgot", { method: "POST", body: { email } });
      toast.success(res.message);
      router.push(`/reset?email=${encodeURIComponent(email.trim().toLowerCase())}`);
    } catch (err) {
      setError(fieldErrors(err).email ?? "");
      toast.error(errorText(err, { highlighted: true }));
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate>
      <FieldGroup>
        <Field data-invalid={!!error || undefined}>
          <FieldLabel htmlFor="email">University email</FieldLabel>
          <Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          <FieldError>{error}</FieldError>
        </Field>
        <SubmitButton pending={pending} pendingText="Sending…" disabled={!email}>
          Send me a code
        </SubmitButton>
      </FieldGroup>
    </form>
  );
}
