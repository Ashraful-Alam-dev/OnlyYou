import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { ApiError } from "@/lib/client-api";

/** One thing my profile still needs before discover and best match open (api `profile_incomplete`). */
export type Missing = { field: string; section: string; message: string };

const FIX: Record<string, string> = {
  gender: "Pick my gender",
  interestedIn: "Choose who I'm into",
  photo: "Add a photo",
  completion: "Fill in more",
};

/** The missing items of a `profile_incomplete` error, or null for any other error. */
export function missingOf(err: unknown): Missing[] | null {
  if (!(err instanceof ApiError) || err.code !== "profile_incomplete") return null;
  const list = err.body.missing as Missing[] | undefined;
  return list?.length ? list : [{ field: "completion", section: "", message: err.message }];
}

/** "Finish your profile first" with each missing item on its own line and a link straight to where it's fixed. */
export function ProfileIncomplete({ missing }: { missing: Missing[] }) {
  return (
    <Alert>
      <AlertTitle>Finish your profile first</AlertTitle>
      <AlertDescription className="space-y-3">
        <ul className="space-y-2">
          {missing.map((m) => (
            <li key={m.field} className="flex flex-wrap items-center justify-between gap-2">
              <span>{m.message}</span>
              <Link
                href={m.section ? `/me/edit#${m.section}` : "/me/edit"}
                className={buttonVariants({ size: "sm", variant: "outline" })}
              >
                {FIX[m.field] ?? "Fix it"}
                <ArrowRight className="size-3.5" />
              </Link>
            </li>
          ))}
        </ul>
      </AlertDescription>
    </Alert>
  );
}
