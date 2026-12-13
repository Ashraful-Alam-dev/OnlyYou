"use client";

import { useCallback, useState } from "react";
import { toast } from "sonner";
import { api, errorText } from "@/lib/client-api";
import type { ShotResult } from "@/lib/discover";
import type { MatchInfo } from "./match-dialog";

type Target = { id: string; name: string; photo: string | null; blurred: boolean };

/** Shoot your shot: POST /interests/:id, then a toast or the match dialog. */
export function useShoot() {
  const [match, setMatch] = useState<MatchInfo | null>(null);
  const [pending, setPending] = useState<Set<string>>(new Set());

  const shoot = useCallback(async (t: Target): Promise<boolean> => {
    setPending((s) => new Set(s).add(t.id));
    try {
      const res = await api<ShotResult>(`/interests/${t.id}`, { method: "POST" });
      if (res.matched) {
        setMatch({ ...t, matchId: res.matchId });
      } else {
        const first = t.name.split(" ")[0];
        toast.success(`Shot sent to ${first}.`, {
          description: res.shotsLeft <= 5 ? `${res.shotsLeft} shots left today.` : "If it's mutual, you'll match.",
        });
      }
      return true;
    } catch (err) {
      toast.error(errorText(err));
      return false;
    } finally {
      setPending((s) => {
        const next = new Set(s);
        next.delete(t.id);
        return next;
      });
    }
  }, []);

  return { shoot, match, closeMatch: () => setMatch(null), pending };
}
