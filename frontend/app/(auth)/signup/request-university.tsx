"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { api, errorText } from "@/lib/client-api";

/** Shown when the email's university isn't listed yet (D-006). */
export function RequestUniversity({ email }: { email: string }) {
  const [name, setName] = useState("");
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState(false);

  async function send() {
    setPending(true);
    try {
      const res = await api<{ message: string }>("/universities/requests", {
        method: "POST",
        body: { email, universityName: name },
      });
      setDone(true);
      toast.success(res.message);
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setPending(false);
    }
  }

  if (done) {
    return (
      <p className="mt-2 rounded-lg bg-primary/5 p-3 text-sm">
        Request sent. We&apos;ll email <b>{email}</b> when your university joins. 🎓
      </p>
    );
  }
  return (
    <div className="mt-2 space-y-2 rounded-lg border border-dashed p-3">
      <p className="text-sm font-medium">Is your university missing? Tell us its name:</p>
      <div className="flex gap-2">
        <Input
          aria-label="University name"
          placeholder="e.g. Begum Rokeya University"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Button type="button" variant="secondary" onClick={send} disabled={pending || name.trim().length < 3}>
          {pending && <Spinner />}
          Request
        </Button>
      </div>
    </div>
  );
}
