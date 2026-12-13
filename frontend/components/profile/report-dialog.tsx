"use client";

import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { ApiError, api, errorText } from "@/lib/client-api";
import { REPORT_REASONS, type ReportReason } from "@/lib/discover";

const MAX_DETAILS = 500;

/**
 * POST /reports: a reason and an optional note. Mount it with a `key` per person so it starts
 * empty. The person is not told; a repeat report of the same person just thanks you again.
 * With `message`, it reports that chat message: admins get a copy of it, never the chat.
 */
export function ReportDialog({
  user,
  message,
  open,
  onOpenChange,
}: {
  user: { id: string; name: string };
  message?: { id: number; body: string } | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [reason, setReason] = useState<ReportReason | "">("");
  const [details, setDetails] = useState("");
  const [pending, setPending] = useState(false);
  const [touched, setTouched] = useState(false);
  const first = user.name.split(" ")[0];

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (!reason || pending) return;
    setPending(true);
    try {
      const note = details.trim();
      await api<{ reported: true; already?: true }>("/reports", {
        method: "POST",
        body: {
          userId: user.id,
          reason,
          ...(note ? { details: note } : {}),
          ...(message ? { messageId: message.id } : {}),
        },
      });
      toast.success("Report sent. Thanks.");
      setReason("");
      setDetails("");
      setTouched(false);
      onOpenChange(false);
    } catch (err) {
      if (err instanceof ApiError && err.status === 429) {
        toast.error(errorText(err), {
          description: "Daily report limit reached.",
        });
      } else if (err instanceof ApiError && err.status === 422) {
        toast.error(err.message || "You can't report yourself.");
        onOpenChange(false);
      } else {
        toast.error(errorText(err));
      }
    } finally {
      setPending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !pending && onOpenChange(o)}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="grid gap-4" noValidate>
          <DialogHeader>
            <DialogTitle>
              {message ? `Report ${first}'s message` : `Report ${first}`}
            </DialogTitle>
            <DialogDescription>
              {message
                ? "Our team sees only this message, never the rest of your chat. "
                : ""}
              Reports are anonymous. In danger? Call 999.
            </DialogDescription>
          </DialogHeader>
          {message && (
            <blockquote className="max-h-28 overflow-y-auto whitespace-pre-wrap break-words rounded-2xl rounded-bl-md bg-muted px-3.5 py-2 text-sm">
              {message.body}
            </blockquote>
          )}
          <Field data-invalid={(touched && !reason) || undefined}>
            <FieldLabel htmlFor="report-reason">What&apos;s wrong?</FieldLabel>
            <NativeSelect
              id="report-reason"
              className="w-full"
              value={reason}
              aria-invalid={(touched && !reason) || undefined}
              onChange={(e) => setReason(e.target.value as ReportReason)}
            >
              <NativeSelectOption value="">Choose a reason…</NativeSelectOption>
              {REPORT_REASONS.map((r) => (
                <NativeSelectOption key={r.key} value={r.key}>
                  {r.label}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            {touched && !reason && <FieldError>Choose a reason.</FieldError>}
          </Field>
          <Field>
            <FieldLabel htmlFor="report-details">
              Anything else? (optional)
            </FieldLabel>
            <Textarea
              id="report-details"
              rows={3}
              maxLength={MAX_DETAILS}
              value={details}
              placeholder="What happened?"
              onChange={(e) => setDetails(e.target.value)}
            />
            <FieldDescription>
              {details.length}/{MAX_DETAILS}
            </FieldDescription>
          </Field>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" variant="destructive" disabled={pending}>
              {pending && <Spinner />}
              Send report
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
