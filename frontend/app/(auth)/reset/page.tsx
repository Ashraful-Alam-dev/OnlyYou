import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthCard, FormSkeleton } from "@/components/auth/auth-card";
import { ResetForm } from "./reset-form";

export const metadata: Metadata = { title: "Set a new password" };

export default function ResetPage() {
  return (
    <AuthCard title="Set a new password" description="Enter the emailed code and a new password. All devices get logged out.">
      <Suspense fallback={<FormSkeleton fields={3} />}>
        <ResetForm />
      </Suspense>
    </AuthCard>
  );
}
