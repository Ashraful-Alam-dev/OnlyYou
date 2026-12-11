"use client";

import { AnimatePresence, motion } from "motion/react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { PasswordInput } from "@/components/auth/password-input";
import { SubmitButton } from "@/components/auth/submit-button";
import { DatePicker } from "@/components/date-picker/date-picker";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api, ApiError, errorText, fieldErrors } from "@/lib/client-api";
import { RequestUniversity } from "./request-university";

/** The latest birth date that is 18 today (the api checks again, in Dhaka time). */
function maxDob(): string {
  const d = new Date();
  d.setFullYear(d.getFullYear() - 18);
  return d.toISOString().slice(0, 10);
}

type Form = { name: string; email: string; dob: string; phone: string; password: string };

export function SignupForm() {
  const router = useRouter();
  const [form, setForm] = useState<Form>({ name: "", email: "", dob: "", phone: "", password: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  const [unknownDomain, setUnknownDomain] = useState<string | null>(null);

  const set = (key: keyof Form) => (value: string) => {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((e) => ({ ...e, [key]: "" }));
    if (key === "email") setUnknownDomain(null);
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const local: Record<string, string> = {};
    if (!form.dob) local.dob = "Pick your date of birth.";
    if (form.password.length < 8) local.password = "At least 8 characters, please.";
    if (Object.keys(local).length) return setErrors(local);

    setPending(true);
    try {
      const res = await api<{ email: string; university: string; emailSent: boolean }>("/auth/signup", {
        method: "POST",
        body: form,
      });
      if (res.emailSent) toast.success(`Welcome, ${res.university} student! Check your inbox for the code. 📬`);
      else toast.warning("Account made, but the email is slow. Press Resend on the next screen.");
      router.push(`/verify?email=${encodeURIComponent(res.email)}`);
    } catch (err) {
      if (err instanceof ApiError && err.code === "university_unknown") {
        // Personal providers (gmail…) get no "request my university" box.
        setUnknownDomain(err.body.requestable ? ((err.body.domain as string | null) ?? "") : null);
        setErrors({ email: err.message });
      } else if (err instanceof ApiError && err.code === "underage") {
        setErrors({ dob: err.message });
      } else if (err instanceof ApiError && err.code === "email_taken") {
        setErrors({ email: err.message });
        toast.info(err.message, { action: { label: "Log in", onClick: () => router.push("/login") } });
      } else {
        setErrors(fieldErrors(err));
        toast.error(errorText(err));
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate>
      <FieldGroup>
        <Field data-invalid={!!errors.name || undefined}>
          <FieldLabel htmlFor="name">Name</FieldLabel>
          <Input
            id="name"
            autoComplete="name"
            required
            minLength={2}
            maxLength={60}
            value={form.name}
            onChange={(e) => set("name")(e.target.value)}
            aria-invalid={!!errors.name || undefined}
          />
          <FieldError>{errors.name}</FieldError>
        </Field>

        <Field data-invalid={!!errors.email || undefined}>
          <FieldLabel htmlFor="email">University email</FieldLabel>
          <Input
            id="email"
            type="email"
            autoComplete="email"
            placeholder="you@du.ac.bd"
            required
            value={form.email}
            onChange={(e) => set("email")(e.target.value)}
            aria-invalid={!!errors.email || undefined}
          />
          <FieldDescription>Your university decides who you meet first. Gmail won&apos;t work here.</FieldDescription>
          <FieldError>{errors.email}</FieldError>
          <AnimatePresence>
            {unknownDomain !== null && (
              <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}>
                <RequestUniversity email={form.email} />
              </motion.div>
            )}
          </AnimatePresence>
        </Field>

        <Field data-invalid={!!errors.dob || undefined}>
          <FieldLabel>Date of birth</FieldLabel>
          <DatePicker type="date" value={form.dob} onChange={set("dob")} max={maxDob()} min="1960-01-01" />
          <FieldDescription>Only your age is ever shown, never the date. 18+ only.</FieldDescription>
          <FieldError>{errors.dob}</FieldError>
        </Field>

        <Field data-invalid={!!errors.phone || undefined}>
          <FieldLabel htmlFor="phone">
            Phone <span className="font-normal text-muted-foreground">(optional)</span>
          </FieldLabel>
          <Input
            id="phone"
            type="tel"
            inputMode="numeric"
            autoComplete="tel-national"
            placeholder="01712345678"
            value={form.phone}
            onChange={(e) => set("phone")(e.target.value)}
            aria-invalid={!!errors.phone || undefined}
          />
          <FieldDescription>Hidden from everyone by default. You choose who sees it later.</FieldDescription>
          <FieldError>{errors.phone}</FieldError>
        </Field>

        <Field data-invalid={!!errors.password || undefined}>
          <FieldLabel htmlFor="password">Password</FieldLabel>
          <PasswordInput
            id="password"
            autoComplete="new-password"
            required
            minLength={8}
            value={form.password}
            onChange={(e) => set("password")(e.target.value)}
            aria-invalid={!!errors.password || undefined}
          />
          <FieldDescription>At least 8 characters. Your ex&apos;s name is not a strong password.</FieldDescription>
          <FieldError>{errors.password}</FieldError>
        </Field>

        <SubmitButton pending={pending} pendingText="Summoning Cupid…">
          Create my account
        </SubmitButton>
      </FieldGroup>
    </form>
  );
}
