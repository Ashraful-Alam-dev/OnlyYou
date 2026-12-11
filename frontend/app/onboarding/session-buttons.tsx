"use client";

import { LogOutIcon, MonitorSmartphoneIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { api, errorText } from "@/lib/client-api";

/** Log out of this device, or of every device (ends every refresh-token family, D-020). */
export function SessionButtons() {
  const router = useRouter();
  const [pending, setPending] = useState<"one" | "all" | null>(null);

  async function logout(all: boolean) {
    setPending(all ? "all" : "one");
    try {
      if (all) {
        const res = await api<{ sessionsEnded: number }>("/auth/logout-all", { method: "POST" });
        toast.success(`Logged out of ${res.sessionsEnded} ${res.sessionsEnded === 1 ? "device" : "devices"}.`);
      } else {
        await api("/auth/logout", { method: "POST" });
        toast.success("Logged out. Come back soon! 👋");
      }
      router.replace("/login");
      router.refresh();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setPending(null);
    }
  }

  return (
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" onClick={() => logout(false)} disabled={pending !== null}>
        {pending === "one" ? <Spinner /> : <LogOutIcon />}
        Log out
      </Button>
      <Button variant="ghost" onClick={() => logout(true)} disabled={pending !== null}>
        {pending === "all" ? <Spinner /> : <MonitorSmartphoneIcon />}
        Log out everywhere
      </Button>
    </div>
  );
}
