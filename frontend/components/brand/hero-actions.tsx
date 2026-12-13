"use client";

import { Compass, LayoutDashboard, LogOut } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api, type Me } from "@/lib/client-api";
import { RequestUniversityDialog } from "./request-university-dialog";

/**
 * The homepage buttons: sign up / log in (and "request your university") when signed out;
 * discover (or the dashboard, for an admin) / log out when signed in.
 */
export function HeroActions() {
  const router = useRouter();
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [admin, setAdmin] = useState(false);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    let live = true;
    fetch("/api/auth/me", { credentials: "same-origin" })
      .then(async (r) => {
        const me = r.ok ? ((await r.json()) as Me) : null;
        if (!live) return;
        setSignedIn(r.ok);
        setAdmin(me?.role === "admin");
      })
      .catch(() => live && setSignedIn(false));
    return () => {
      live = false;
    };
  }, []);

  async function logout() {
    setPending(true);
    await api("/auth/logout", { method: "POST" }).catch(() => undefined);
    setSignedIn(false);
    setPending(false);
    router.refresh();
  }

  if (signedIn === null) return <Skeleton className="h-10 w-72" />;
  if (signedIn) {
    return (
      <div className="flex flex-wrap gap-3">
        {admin ? (
          <Link href="/admin" className={buttonVariants({ size: "lg" })}>
            <LayoutDashboard /> Go to dashboard
          </Link>
        ) : (
          <Link href="/discover" className={buttonVariants({ size: "lg" })}>
            <Compass /> Go to Discover
          </Link>
        )}
        <Button size="lg" variant="outline" onClick={logout} disabled={pending}>
          <LogOut /> Log out
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap gap-3">
      <Link href="/signup" className={buttonVariants({ size: "lg" })}>
        Sign up with your university email ✨
      </Link>
      <Link href="/login" className={buttonVariants({ size: "lg", variant: "outline" })}>
        I already have an account
      </Link>
      <RequestUniversityDialog className="basis-full justify-start px-0 text-muted-foreground" />
    </div>
  );
}
