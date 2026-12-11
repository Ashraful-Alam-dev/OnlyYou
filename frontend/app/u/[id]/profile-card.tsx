"use client";

import { Ban, Flag, GraduationCap, Heart, MapPin, MoreHorizontal } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { motion } from "motion/react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { MatchDialog } from "@/components/discover/match-dialog";
import { useShoot } from "@/components/discover/use-shoot";
import { ContactLinks, hasContacts } from "@/components/profile/contact-links";
import { ReportDialog } from "@/components/profile/report-dialog";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { api, errorText } from "@/lib/client-api";
import { type ProfileView, cap, placeLabel } from "@/lib/discover";
import { OBJECTIVES } from "@/lib/profile";
import { cn } from "@/lib/utils";

export function ProfileCard({ view }: { view: ProfileView }) {
  const { profile: p, relation } = view;
  const router = useRouter();
  const { shoot, match, closeMatch, pending } = useShoot();
  const [shot, setShot] = useState(view.shot);
  const [matched, setMatched] = useState(relation === "match");
  const [photo, setPhoto] = useState(0);
  const [reporting, setReporting] = useState(false);
  const blurred = p.photoMode === "blurred";
  const objective = OBJECTIVES.find((o) => o.key === p.objective);
  const place = [p.area, placeLabel(p)].filter(Boolean).join(", ");

  const onShoot = async () => {
    setShot(true);
    const ok = await shoot({ id: p.id, name: p.name, photo: p.photos[0]?.thumb ?? null, blurred });
    if (!ok) setShot(false);
    else if (relation === "admirer") {
      // They shot first: this makes it mutual, and the api now sends their contact details.
      setMatched(true);
      router.refresh();
    }
  };

  const onBlock = async () => {
    if (!window.confirm(`Block ${p.name}? You won't see each other anywhere, and any match ends.`)) return;
    try {
      await api(`/blocks/${p.id}`, { method: "POST" });
      toast.success(`${p.name} is blocked.`);
      router.replace("/discover");
    } catch (err) {
      toast.error(errorText(err));
    }
  };

  const current = p.photos[photo];
  return (
    <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="space-y-5">
      <div className="relative aspect-[4/5] overflow-hidden rounded-2xl border bg-muted sm:aspect-[4/3]">
        {current ? (
          <Image
            src={current.full}
            alt={`${p.name}'s photo ${photo + 1}`}
            fill
            unoptimized
            priority
            sizes="(min-width: 672px) 672px, 100vw"
            className={cn("object-cover", blurred && "scale-110 blur-2xl")}
          />
        ) : (
          <div className="flex size-full items-center justify-center text-6xl">🙂</div>
        )}
        {p.photos.length > 1 && (
          <div className="absolute inset-x-0 top-2 flex justify-center gap-1.5">
            {p.photos.map((ph, i) => (
              <button
                key={ph.id}
                type="button"
                aria-label={`Photo ${i + 1}`}
                onClick={() => setPhoto(i)}
                className={cn("h-1.5 w-8 rounded-full bg-white/50", i === photo && "bg-white")}
              />
            ))}
          </div>
        )}
        {blurred && (
          <Badge variant="secondary" className="absolute bottom-3 left-3">
            🙈 Blind date: photos stay blurred
          </Badge>
        )}
      </div>

      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">
            {p.name}, {p.age}
          </h1>
          {p.university && (
            <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <GraduationCap className="size-4" />
              {[p.university.shortName, p.department, p.session].filter(Boolean).join(" · ")}
            </p>
          )}
          {place && (
            <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <MapPin className="size-4" /> {place}
            </p>
          )}
        </div>
        {relation !== "self" && (
          <DropdownMenu>
            <DropdownMenuTrigger className={buttonVariants({ variant: "ghost", size: "icon" })} aria-label="More">
              <MoreHorizontal />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => setReporting(true)}>
                <Flag /> Report {p.name.split(" ")[0]}
              </DropdownMenuItem>
              <DropdownMenuItem variant="destructive" onClick={onBlock}>
                <Ban /> Block {p.name.split(" ")[0]}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      {relation === "admirer" && !matched && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-100">
          👀 {p.name.split(" ")[0]} shot their shot at you. Shoot back and it&apos;s a match!
        </div>
      )}

      {relation === "self" ? (
        <Link href="/me/edit" className={buttonVariants({ className: "w-full" })}>
          Edit my profile
        </Link>
      ) : matched ? (
        <div className="rounded-lg border bg-muted/50 p-3 text-center text-sm">💘 You matched! Say hi using the details below.</div>
      ) : (
        <Button size="lg" className="w-full" onClick={onShoot} disabled={shot || pending.has(p.id)}>
          <Heart className={cn(shot && "fill-current")} />
          {shot ? "Shot sent" : "Shoot your shot"}
        </Button>
      )}

      <div className="flex flex-wrap gap-2">
        {objective && (
          <Badge variant="secondary">
            {objective.emoji} {objective.label}
          </Badge>
        )}
        {p.gender && <Badge variant="outline">{cap(p.gender.replace("_", " "))}</Badge>}
        {p.profession && <Badge variant="outline">{p.profession}</Badge>}
      </div>

      <Section title="About">{p.bio}</Section>
      {p.hobbies.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">Hobbies</h2>
          <div className="flex flex-wrap gap-1.5">
            {p.hobbies.map((h) => (
              <Badge key={h} variant="outline">
                {h}
              </Badge>
            ))}
          </div>
        </section>
      )}
      <Section title="Thoughts on life">{p.lifeThoughts}</Section>
      <Section title="Looking for">{p.partnerPreferences}</Section>

      {relation !== "self" && (matched || hasContacts(p)) && (
        <section className="space-y-3 rounded-xl border p-4">
          <h2 className="text-sm font-semibold">Get in touch</h2>
          {hasContacts(p) ? (
            <ContactLinks contacts={p} />
          ) : (
            // Just matched on this page: the details come with the next load of the profile.
            <p className="text-sm text-muted-foreground">
              {matched && relation !== "match" ? (
                <button type="button" className="underline underline-offset-4" onClick={() => router.refresh()}>
                  Show {p.name.split(" ")[0]}&apos;s contact details
                </button>
              ) : (
                `${p.name.split(" ")[0]} hasn't added any contact details yet.`
              )}
            </p>
          )}
          <p className="text-xs text-muted-foreground">Chat coming soon 💬</p>
        </section>
      )}

      {relation !== "self" && (
        <div className="flex justify-center">
          <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => setReporting(true)}>
            <Flag /> Report {p.name.split(" ")[0]}
          </Button>
        </div>
      )}
      <ReportDialog key={p.id} user={p} open={reporting} onOpenChange={setReporting} />

      <MatchDialog
        match={match}
        onClose={() => {
          closeMatch();
          setMatched(true);
          router.refresh();
        }}
      />
    </motion.div>
  );
}

function Section({ title, children }: { title: string; children: string | null }) {
  if (!children) return null;
  return (
    <section className="space-y-1">
      <h2 className="text-sm font-semibold">{title}</h2>
      <p className="whitespace-pre-line text-sm text-muted-foreground">{children}</p>
    </section>
  );
}

export function ProfileSkeleton() {
  return (
    <div className="space-y-5">
      <Skeleton className="aspect-[4/5] w-full rounded-2xl sm:aspect-[4/3]" />
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-4 w-64" />
      <Skeleton className="h-11 w-full" />
      <Skeleton className="h-20 w-full" />
    </div>
  );
}
