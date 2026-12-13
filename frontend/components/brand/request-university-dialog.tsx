"use client";

import { Building2, CheckCircle2 } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { ApiError, api, errorText } from "@/lib/client-api";

type Result = { kind: "sent"; email: string } | { kind: "known" } | null;

/**
 * Public "my university isn't listed" (D-006): POST /universities/requests, no account needed.
 * An admin approves it in /admin/universities, which adds the university and its email domain.
 */
export function RequestUniversityDialog({ className }: { className?: string }) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [pending, setPending] = useState(false);
  const [errors, setErrors] = useState<{ email?: string; name?: string; form?: string }>({});
  const [result, setResult] = useState<Result>(null);

  const reset = () => {
    setEmail("");
    setName("");
    setErrors({});
    setResult(null);
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    const next: typeof errors = {};
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) next.email = "Enter your university email.";
    if (name.trim().length < 3) next.name = "Enter the university's name (3 characters or more).";
    setErrors(next);
    if (Object.keys(next).length || pending) return;
    setPending(true);
    try {
      await api("/universities/requests", { method: "POST", body: { email: email.trim(), universityName: name.trim() } });
      setResult({ kind: "sent", email: email.trim() });
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) setResult({ kind: "known" });
      else if (err instanceof ApiError && err.status === 422) setErrors({ email: err.message });
      else setErrors({ form: errorText(err) });
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <Button type="button" variant="link" className={className} onClick={() => setOpen(true)}>
        <Building2 /> University not listed? Request it
      </Button>
      <Dialog
        open={open}
        onOpenChange={(o) => {
          if (pending) return;
          setOpen(o);
          if (!o) reset();
        }}
      >
        <DialogContent className="sm:max-w-md">
          {result?.kind === "sent" ? (
            <div className="grid gap-4 py-2 text-center">
              <CheckCircle2 className="mx-auto size-12 text-emerald-500" />
              <DialogHeader className="items-center text-center">
                <DialogTitle>Request sent 🎓</DialogTitle>
                <DialogDescription>
                  We&apos;ll check your university and email <b>{result.email}</b> once it&apos;s added. Then you can sign up.
                </DialogDescription>
              </DialogHeader>
              <Button onClick={() => setOpen(false)}>Done</Button>
            </div>
          ) : result?.kind === "known" ? (
            <div className="grid gap-4 py-2 text-center">
              <span className="text-5xl">🎉</span>
              <DialogHeader className="items-center text-center">
                <DialogTitle>Good news: it&apos;s already here</DialogTitle>
                <DialogDescription>We already know this university. You can sign up with that email right now.</DialogDescription>
              </DialogHeader>
              <Link href="/signup" className={buttonVariants()}>
                Sign up
              </Link>
            </div>
          ) : (
            <form onSubmit={submit} className="grid gap-4" noValidate>
              <DialogHeader>
                <DialogTitle>Request your university</DialogTitle>
                <DialogDescription>
                  OnlyYou is for verified students. Tell us your university and its email, and we&apos;ll add it.
                </DialogDescription>
              </DialogHeader>
              <FieldGroup>
                <Field data-invalid={!!errors.email || undefined}>
                  <FieldLabel htmlFor="req-email">Your university email</FieldLabel>
                  <Input
                    id="req-email"
                    type="email"
                    autoComplete="email"
                    placeholder="you@student.brur.ac.bd"
                    value={email}
                    aria-invalid={!!errors.email || undefined}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                  {errors.email ? <FieldError>{errors.email}</FieldError> : <FieldDescription>Not Gmail or Yahoo: the one your university gave you.</FieldDescription>}
                </Field>
                <Field data-invalid={!!errors.name || undefined}>
                  <FieldLabel htmlFor="req-name">University name</FieldLabel>
                  <Input
                    id="req-name"
                    placeholder="e.g. Begum Rokeya University"
                    maxLength={120}
                    value={name}
                    aria-invalid={!!errors.name || undefined}
                    onChange={(e) => setName(e.target.value)}
                  />
                  {errors.name && <FieldError>{errors.name}</FieldError>}
                </Field>
              </FieldGroup>
              {errors.form && <p className="text-sm text-destructive">{errors.form}</p>}
              <DialogFooter>
                <Button type="button" variant="outline" disabled={pending} onClick={() => setOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={pending}>
                  {pending && <Spinner />}
                  Send request
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
