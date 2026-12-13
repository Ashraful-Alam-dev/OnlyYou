import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthCard, FormSkeleton } from "@/components/auth/auth-card";
import { VerifyForm } from "./verify-form";

export const metadata: Metadata = { title: "Verify your email" };

export default function VerifyPage() {
  return (
    <AuthCard title="Check your inbox" description="Enter the 6-digit code we emailed you. It expires in 10 minutes.">
      {/* The email comes from ?email=, a request value, so it streams in behind a boundary. */}
      <Suspense fallback={<FormSkeleton fields={1} />}>
        <VerifyForm />
      </Suspense>
    </AuthCard>
  );
}
