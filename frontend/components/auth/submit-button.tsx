import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";

/** Full-width submit with the pending state every server call needs (D-017 rule 3). */
export function SubmitButton({
  pending,
  children,
  pendingText,
  disabled,
}: {
  pending: boolean;
  children: React.ReactNode;
  pendingText?: string;
  disabled?: boolean;
}) {
  return (
    <Button type="submit" size="lg" className="w-full" disabled={pending || disabled} aria-busy={pending}>
      {pending && <Spinner />}
      {pending ? (pendingText ?? children) : children}
    </Button>
  );
}
