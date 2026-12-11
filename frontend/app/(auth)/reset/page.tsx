import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthCard, FormSkeleton } from "@/components/auth/auth-card";
import { ResetForm } from "./reset-form";

export const metadata: Metadata = { title: "Set a new password" };

export default function ResetPage() {
  return (
    <AuthCard title="Set a new password 🔑" description="Enter the code from your email and pick a new password. Every device will be logged out.">
      <Suspense fallback={<FormSkeleton fields={3} />}>
        <ResetForm />
      </Suspense>
    </AuthCard>
  );
}
