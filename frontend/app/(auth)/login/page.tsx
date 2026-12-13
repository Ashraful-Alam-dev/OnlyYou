import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AdminsOut } from "@/components/auth/admins-out";
import { AuthCard, FormSkeleton } from "@/components/auth/auth-card";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Log in" };

export default function LoginPage() {
  return (
    <AuthCard
      title="Welcome back"
      description="Log in with your university email."
      footer={
        <>
          New here?{" "}
          <Link href="/signup" className="font-medium text-primary underline-offset-4 hover:underline">
            Make an account
          </Link>
        </>
      }
    >
      <AdminsOut />
      <Suspense fallback={<FormSkeleton fields={2} />}>
        <LoginForm />
      </Suspense>
    </AuthCard>
  );
}
