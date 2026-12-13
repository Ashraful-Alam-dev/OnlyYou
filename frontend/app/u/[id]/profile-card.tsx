"use client";

import {
  ArrowLeft,
  Ban,
  BadgeCheck,
  Briefcase,
  CalendarDays,
  Flag,
  GraduationCap,
  Heart,
  MapPin,
  MessageCircle,
  MoreHorizontal,
  Pencil,
  Sparkles,
  UserRound,
} from "lucide-react";
import Link from "next/link";
import { motion } from "motion/react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { MatchDialog } from "@/components/discover/match-dialog";
import { useShoot } from "@/components/discover/use-shoot";
import { ContactLinks, hasContacts } from "@/components/profile/contact-links";
import { PhotoGallery } from "@/components/profile/photo-gallery";
import { ReportDialog } from "@/components/profile/report-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { api, errorText } from "@/lib/client-api";
import { type ProfileView, cap, placeLabel } from "@/lib/discover";
import { OBJECTIVES } from "@/lib/profile";
import { cn } from "@/lib/utils";

/**
 * Someone's profile, laid out like a modern dating app: a full photo stack with the essentials on
 * it, then prompt cards (About me, Thoughts on life, Looking for), the basics at a glance, and a
 * sticky action bar at the bottom: Shoot your shot, or Message once you matched.
 */
export function ProfileCard({ view }: { view: ProfileView }) {
  const { profile: p, relation } = view;
  const router = useRouter();
  const { shoot, match, closeMatch, pending } = useShoot();
  const [shot, setShot] = useState(view.shot);
  const [matched, setMatched] = useState(relation === "match");
  const [matchId, setMatchId] = useState(view.matchId ?? null);
  const [reporting, setReporting] = useState(false);
  const blurred = p.photoMode === "blurred";
  const first = p.name.split(" ")[0];
  const objectives = OBJECTIVES.filter((o) => p.objectives.includes(o.key));
  const place = [p.area, placeLabel(p)].filter(Boolean).join(", ");
  const self = relation === "self";

  const onShoot = async () => {
    setShot(true);
    const ok = await shoot({
      id: p.id,
      name: p.name,
      photo: p.photos[0]?.thumb ?? null,
      blurred,
    });
    if (!ok) setShot(false);
  };

  const onBlock = async () => {
    if (
      !window.confirm(
        `Block ${p.name}? You'll hide from each other and any match ends.`,
      )
    )
      return;
    try {
      await api(`/blocks/${p.id}`, { method: "POST" });
      toast.success(`${p.name} is blocked.`);
      router.replace("/discover");
    } catch (err) {
      toast.error(errorText(err));
    }
  };

  const basics = [
    {
      icon: GraduationCap,
      label: "University",
      value: p.university
        ? `${p.university.name}${p.department ? ` · ${p.department}` : ""}`
        : null,
    },
    { icon: CalendarDays, label: "Session", value: p.session },
    { icon: Briefcase, label: "Work", value: p.profession },
    {
      icon: UserRound,
      label: "Gender",
      value: p.gender ? cap(p.gender.replace("_", " ")) : null,
    },
    { icon: MapPin, label: "Lives in", value: place || null },
  ].filter((b) => b.value);

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      className="space-y-4 pb-28"
    >
      <div className="flex items-center justify-between">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => router.back()}
          className="-ml-2"
        >
          <ArrowLeft /> Back
        </Button>
        {!self && (
          <DropdownMenu>
            <DropdownMenuTrigger
              className={buttonVariants({ variant: "ghost", size: "icon" })}
              aria-label="More options"
            >
              <MoreHorizontal />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem onClick={() => setReporting(true)}>
                <Flag /> Report {first}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={onBlock}>
                <Ban /> Block {first}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      {/* phones: one column. md+: photos pinned on the left, details scroll on the right */}
      <div className="grid gap-4 md:grid-cols-2 md:gap-6">
        <div className="md:sticky md:top-20 md:self-start">
          <PhotoGallery
            photos={p.photos}
            name={p.name}
            blurred={blurred}
            className="aspect-[4/5] max-h-[calc(100dvh-10rem)] w-full rounded-3xl shadow-lg"
          >
            <div className="flex items-end justify-between gap-3">
              <div className="min-w-0">
                <h1 className="flex items-center gap-2 text-3xl font-bold tracking-tight drop-shadow">
                  <span className="truncate">{first}</span>
                  <span className="font-light">{p.age}</span>
                  <BadgeCheck
                    className="size-6 shrink-0 fill-sky-500 text-white"
                    aria-label="Verified student"
                  />
                </h1>
                {p.university && (
                  <p className="mt-1 flex items-center gap-1.5 text-sm text-white/90">
                    <GraduationCap className="size-4 shrink-0" />
                    <span className="truncate">
                      {[p.university.shortName, p.department]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </p>
                )}
                {placeLabel(p) && (
                  <p className="mt-0.5 flex items-center gap-1.5 text-sm text-white/80">
                    <MapPin className="size-4 shrink-0" /> {placeLabel(p)}
                  </p>
                )}
              </div>
            </div>
            {(objectives.length > 0 || blurred) && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {objectives.map((o) => (
                  <span
                    key={o.key}
                    className="rounded-full bg-white/20 px-2.5 py-1 text-xs font-medium backdrop-blur-md"
                  >
                    {o.emoji} {o.label}
                  </span>
                ))}
                {blurred && (
                  <span className="rounded-full bg-white/20 px-2.5 py-1 text-xs font-medium backdrop-blur-md">
                    🙈 Photos stay blurred
                  </span>
                )}
              </div>
            )}
          </PhotoGallery>
        </div>
        <div className="space-y-4">
          {relation === "admirer" && !matched && (
            <motion.div
              initial={{ opacity: 0, scale: 0.98 }}
              animate={{ opacity: 1, scale: 1 }}
              className="flex items-center gap-3 rounded-2xl bg-gradient-to-r from-rose-500 to-pink-500 p-4 text-white shadow-md"
            >
              <span className="text-2xl">👀</span>
              <p className="text-sm font-medium">
                {first} already shot their shot at you. Shoot back and it&apos;s
                a match.
              </p>
            </motion.div>
          )}

          <Prompt label="About me">{p.bio}</Prompt>

          {basics.length > 0 && (
            <Card>
              <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                The basics
              </h2>
              <ul className="grid gap-3 sm:grid-cols-2">
                {basics.map((b) => (
                  <li key={b.label} className="flex items-start gap-3">
                    <span className="grid size-9 shrink-0 place-items-center rounded-full bg-primary/10 text-primary">
                      <b.icon className="size-4" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs text-muted-foreground">{b.label}</p>
                      <p className="text-sm font-medium leading-snug">
                        {b.value}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          {p.hobbies.length > 0 && (
            <Card>
              <h2 className="mb-3 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <Sparkles className="size-3.5" /> Into
              </h2>
              <div className="flex flex-wrap gap-2">
                {p.hobbies.map((h) => (
                  <span
                    key={h}
                    className="rounded-full border bg-background px-3 py-1.5 text-sm font-medium capitalize"
                  >
                    {h}
                  </span>
                ))}
              </div>
            </Card>
          )}

          <Prompt label="Thoughts on life">{p.lifeThoughts}</Prompt>
          <Prompt label="I'm looking for">{p.partnerPreferences}</Prompt>

          {!self && (matched || hasContacts(p)) && (
            <Card>
              <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Get in touch
              </h2>
              {hasContacts(p) ? (
                <ContactLinks contacts={p} />
              ) : (
                // Just matched on this page: the details come with the next load of the profile.
                <p className="text-sm text-muted-foreground">
                  {matched && relation !== "match" ? (
                    <button
                      type="button"
                      className="underline underline-offset-4"
                      onClick={() => router.refresh()}
                    >
                      Show {first}&apos;s contact details
                    </button>
                  ) : (
                    `${first} has no contact details yet.`
                  )}
                </p>
              )}
            </Card>
          )}
        </div>
      </div>

      {/* sticky action bar */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t bg-background/80 pb-[env(safe-area-inset-bottom)] backdrop-blur-lg">
        <div className="mx-auto flex max-w-md items-center gap-3 px-4 py-3">
          {self ? (
            <Link
              href="/me/edit"
              className={buttonVariants({
                size: "lg",
                className: "h-12 flex-1 rounded-full text-base",
              })}
            >
              <Pencil /> Edit my profile
            </Link>
          ) : matched ? (
            matchId ? (
              <Link
                href={`/chats/${matchId}`}
                className={buttonVariants({
                  size: "lg",
                  className:
                    "h-12 flex-1 rounded-full bg-gradient-to-r from-rose-500 to-pink-500 text-base text-white hover:opacity-95",
                })}
              >
                <MessageCircle /> Message {first}
              </Link>
            ) : (
              <Link
                href="/chats"
                className={buttonVariants({
                  size: "lg",
                  className: "h-12 flex-1 rounded-full text-base",
                })}
              >
                <MessageCircle /> Open chats
              </Link>
            )
          ) : (
            <motion.div className="flex-1" whileTap={{ scale: 0.97 }}>
              <Button
                size="lg"
                onClick={onShoot}
                disabled={shot || pending.has(p.id)}
                className={cn(
                  "h-12 w-full rounded-full text-base",
                  !shot &&
                    "bg-gradient-to-r from-rose-500 to-pink-500 text-white shadow-lg shadow-rose-500/25 hover:opacity-95",
                )}
              >
                <Heart className={cn(shot && "fill-current")} />
                {shot
                  ? `Shot sent to ${first}`
                  : relation === "admirer"
                    ? `Shoot back at ${first}`
                    : "Shoot your shot"}
              </Button>
            </motion.div>
          )}
        </div>
      </div>

      <ReportDialog
        key={p.id}
        user={p}
        open={reporting}
        onOpenChange={setReporting}
      />
      <MatchDialog
        match={match}
        onClose={() => {
          if (match?.matchId) setMatchId(match.matchId);
          closeMatch();
          setMatched(true);
          router.refresh();
        }}
      />
    </motion.div>
  );
}

function Card({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn("rounded-3xl border bg-card p-5 shadow-sm", className)}
    >
      {children}
    </section>
  );
}

/** A Hinge-style prompt: small label, the answer big. */
function Prompt({
  label,
  children,
}: {
  label: string;
  children: string | null;
}) {
  if (!children) return null;
  return (
    <Card>
      <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        {label}
      </h2>
      <p className="mt-2 whitespace-pre-line text-xl font-semibold leading-snug tracking-tight">
        {children}
      </p>
    </Card>
  );
}

export function ProfileSkeleton() {
  return (
    <div className="space-y-4">
      <Skeleton className="h-8 w-20" />
      <div className="grid gap-4 md:grid-cols-2 md:gap-6">
        <Skeleton className="aspect-[4/5] max-h-[calc(100dvh-10rem)] w-full rounded-3xl" />
        <div className="space-y-4">
          <Skeleton className="h-28 w-full rounded-3xl" />
          <Skeleton className="h-40 w-full rounded-3xl" />
        </div>
      </div>
    </div>
  );
}
