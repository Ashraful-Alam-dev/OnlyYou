import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthCard, FormSkeleton } from "@/components/auth/auth-card";
import { VerifyForm } from "./verify-form";

export const metadata: Metadata = { title: "Verify your email" };

export default function VerifyPage() {
  return (
    <AuthCard title="Check your inbox 📬" description="We sent a 6-digit code to your university email. It works for 10 minutes.">
      {/* The email comes from ?email=, a request value, so it streams in behind a boundary. */}
      <Suspense fallback={<FormSkeleton fields={1} />}>
        <VerifyForm />
      </Suspense>
    </AuthCard>
  );
}
