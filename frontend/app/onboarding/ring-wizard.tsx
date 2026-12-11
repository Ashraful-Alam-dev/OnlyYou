"use client";

import { CheckCircle2Icon, ChevronRightIcon, PencilIcon, SettingsIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ProfileRing } from "@/components/brand/profile-ring";
import { FadeIn, Stagger, StaggerItem } from "@/components/motion/fade-in";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { GROUP_LABELS, ringGroups, type MyProfile } from "@/lib/profile";
import { cn } from "@/lib/utils";
import { SessionButtons } from "./session-buttons";

/** The signed-in home for now: the big ring. Tap an arc (or a row) to jump to that section. */
export function RingWizard({ profile }: { profile: MyProfile }) {
  const router = useRouter();
  const { completion } = profile;
  const jump = (key: string) => router.push(`/me/edit#${key}`);
  const discoverable = completion.total >= 60 && profile.photos.some((p) => p.position === 0);

  return (
    <FadeIn>
      <Card>
        <CardHeader className="text-center">
          <CardTitle className="text-2xl">Hey {profile.name.split(" ")[0]}! 💘</CardTitle>
          <CardDescription>
            {profile.university?.name ?? "OnlyYou HQ"} · {profile.email}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="grid place-items-center">
            <ProfileRing groups={ringGroups(completion)} size={260} stroke={20} label={completion.rizz} onSelect={jump} />
            <p className="mt-3 text-center text-sm text-muted-foreground">
              {profile.settings.paused
                ? "Ghost mode is on: nobody new can find you. Turn it off in Privacy. 👻"
                : discoverable
                  ? "You're discoverable. Cupid has your file. 🏹"
                  : "Reach 60% with a profile photo and people can find you. Tap an arc to fill it."}
            </p>
          </div>

          <Stagger className="divide-y rounded-lg border">
            {completion.groups.map((g) => {
              const done = g.score === g.max;
              return (
                <StaggerItem key={g.key}>
                  <button
                    type="button"
                    onClick={() => jump(g.key)}
                    className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none"
                  >
                    {done ? (
                      <CheckCircle2Icon className="size-5 shrink-0 text-emerald-500" />
                    ) : (
                      <span className="grid size-5 shrink-0 place-items-center rounded-full border text-[10px] tabular-nums text-muted-foreground">
                        {g.max - g.score}
                      </span>
                    )}
                    <span className="flex-1">
                      <span className="block text-sm font-medium">{GROUP_LABELS[g.key]}</span>
                      <span className={cn("block text-xs text-muted-foreground", done && "sr-only")}>
                        {done ? "Complete" : `Missing: ${g.missing.join(", ")}`}
                      </span>
                    </span>
                    <span className="text-xs tabular-nums text-muted-foreground">
                      {g.score}/{g.max}
                    </span>
                    <ChevronRightIcon className="size-4 text-muted-foreground" />
                  </button>
                </StaggerItem>
              );
            })}
          </Stagger>
        </CardContent>
        <CardFooter className="flex flex-wrap justify-between gap-2">
          <div className="flex flex-wrap gap-2">
            <Link href="/me/edit" className={buttonVariants()}>
              <PencilIcon /> Edit profile
            </Link>
            <Link href="/me/settings" className={buttonVariants({ variant: "outline" })}>
              <SettingsIcon /> Privacy
            </Link>
          </div>
          <SessionButtons />
        </CardFooter>
      </Card>
    </FadeIn>
  );
}
