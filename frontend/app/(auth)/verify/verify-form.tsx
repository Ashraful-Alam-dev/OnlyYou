"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { OtpInput } from "@/components/auth/otp-input";
import { SubmitButton } from "@/components/auth/submit-button";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field";
import { api, ApiError, errorText, type Me } from "@/lib/client-api";

const RESEND_SECONDS = 60;

export function VerifyForm() {
  const router = useRouter();
  const email = useSearchParams().get("email") ?? "";
  const [code, setCode] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [shake, setShake] = useState(0);
  const [wait, setWait] = useState(RESEND_SECONDS);
  const [resending, setResending] = useState(false);

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  if (!email) {
    return (
      <p className="text-sm text-muted-foreground">
        We lost track of your email. <Link href="/signup" className="text-primary underline">Sign up</Link> or{" "}
        <Link href="/login" className="text-primary underline">log in</Link> again.
      </p>
    );
  }

  async function verify(value = code) {
    if (value.length !== 6 || pending) return;
    setPending(true);
    setError("");
    try {
      const me = await api<Me>("/auth/verify-email", { method: "POST", body: { email, code: value } });
      toast.success(`You're in, ${me.name.split(" ")[0]}! Let's fill your rizz ring. 💘`);
      router.replace("/onboarding");
    } catch (err) {
      setError(errorText(err));
      setCode("");
      setShake((s) => s + 1);
      if (err instanceof ApiError && err.code === "already_verified") router.replace("/login");
    } finally {
      setPending(false);
    }
  }

  async function resend() {
    setResending(true);
    try {
      await api("/auth/resend-otp", { method: "POST", body: { email } });
      toast.success("New code on its way. The old one no longer works.");
      setWait(RESEND_SECONDS);
      setError("");
      setCode("");
    } catch (err) {
      toast.error(errorText(err));
      if (err instanceof ApiError && err.retryAfter) setWait(err.retryAfter);
    } finally {
      setResending(false);
    }
  }

  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        void verify();
      }}
    >
      <p className="text-center text-sm">
        Code sent to <b className="break-all">{email}</b>
      </p>
      <OtpInput value={code} onChange={setCode} onComplete={verify} disabled={pending} invalid={!!error} shake={shake} />
      <FieldError className="text-center">{error}</FieldError>
      <SubmitButton pending={pending} pendingText="Checking…" disabled={code.length !== 6}>
        Verify
      </SubmitButton>
      <div className="text-center text-sm text-muted-foreground">
        Nothing yet? Check spam, then{" "}
        <Button type="button" variant="link" className="h-auto p-0" disabled={wait > 0 || resending} onClick={resend}>
          {wait > 0 ? `resend in ${wait}s` : resending ? "sending…" : "resend the code"}
        </Button>
      </div>
    </form>
  );
}
