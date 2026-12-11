"use client";

import { useState, type FormEvent, type ReactNode } from "react";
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
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { errorText } from "@/lib/client-api";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: ReactNode;
  confirmLabel: string;
  destructive?: boolean;
  /** Ask for a reason / note (3..300 chars). Off: a plain "are you sure". */
  reason?: { label: string; placeholder?: string; hint?: string };
  /** Extra fields above the reason (days select, action choice …). */
  children?: ReactNode;
  /** Keeps the confirm button off, e.g. while a form in `children` is incomplete. */
  disabled?: boolean;
  /** Wider dialog for forms. */
  wide?: boolean;
  /** Runs the action; resolves to the toast line. A throw keeps the dialog open and toasts the error. */
  onConfirm: (reason: string) => Promise<string>;
};

/**
 * The confirm dialog of every admin action: optional reason textarea, a pending spinner on the
 * button, a toast either way. Mount it with a `key` per target so the reason starts empty.
 */
export function ActionDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  destructive,
  reason,
  children,
  wide,
  disabled,
  onConfirm,
}: Props) {
  const [text, setText] = useState("");
  const [pending, setPending] = useState(false);
  const [touched, setTouched] = useState(false);

  const trimmed = text.trim();
  const invalid = reason ? trimmed.length < 3 || trimmed.length > 300 : false;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (invalid || pending || disabled) return;
    setPending(true);
    try {
      toast.success(await onConfirm(trimmed));
      onOpenChange(false);
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setPending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !pending && onOpenChange(o)}>
      <DialogContent className={wide ? "sm:max-w-lg" : "sm:max-w-md"}>
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {description && <DialogDescription>{description}</DialogDescription>}
          </DialogHeader>
          {children}
          {reason && (
            <Field data-invalid={(touched && invalid) || undefined}>
              <FieldLabel htmlFor="admin-reason">{reason.label}</FieldLabel>
              <Textarea
                id="admin-reason"
                value={text}
                maxLength={300}
                placeholder={reason.placeholder}
                aria-invalid={(touched && invalid) || undefined}
                onChange={(e) => setText(e.target.value)}
              />
              {touched && invalid ? (
                <FieldError>Please write at least 3 characters (300 at most).</FieldError>
              ) : (
                reason.hint && <FieldDescription>{reason.hint}</FieldDescription>
              )}
            </Field>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" variant={destructive ? "destructive" : "default"} disabled={pending || disabled}>
              {pending && <Spinner />}
              {confirmLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
