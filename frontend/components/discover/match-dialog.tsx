"use client";

import { MessageCircle } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { motion, useReducedMotion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { ContactLinks, hasContacts, type Contacts } from "@/components/profile/contact-links";
import { buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/client-api";
import type { ProfileView } from "@/lib/discover";

/** `id` is the other person; `matchId` opens the chat (missing only for an older match row). */
export type MatchInfo = { id: string; name: string; photo: string | null; blurred: boolean; matchId?: string | null };

const COLORS = ["#f43f5e", "#ec4899", "#f59e0b", "#a855f7", "#22c55e", "#3b82f6"];

/** Cheap confetti: 40 motion squares flung out from the middle. No library, no canvas. */
function Confetti() {
  const reduce = useReducedMotion();
  const bits = useMemo(
    () =>
      Array.from({ length: 40 }, (_, i) => {
        const angle = (i / 40) * Math.PI * 2 + ((i * 7919) % 10) / 20;
        const dist = 120 + ((i * 104729) % 120);
        return { x: Math.cos(angle) * dist, y: Math.sin(angle) * dist - 60, rotate: (i * 47) % 360, color: COLORS[i % COLORS.length] };
      }),
    [],
  );
  if (reduce) return null;
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-visible">
      {bits.map((b, i) => (
        <motion.span
          key={i}
          className="absolute size-2 rounded-[2px]"
          style={{ backgroundColor: b.color }}
          initial={{ x: 0, y: 0, opacity: 1, rotate: 0, scale: 0.6 }}
          animate={{ x: b.x, y: [0, b.y, b.y + 160], opacity: [1, 1, 0], rotate: b.rotate * 3, scale: 1 }}
          transition={{ duration: 1.6, ease: "easeOut" }}
        />
      ))}
    </div>
  );
}

/** Matches always see each other's contact details: GET /users/:id now carries them. */
function MatchContacts({ id, first }: { id: string; first: string }) {
  const [state, setState] = useState<{ contacts: Contacts } | "loading" | "error">("loading");
  useEffect(() => {
    let live = true;
    api<ProfileView>(`/users/${encodeURIComponent(id)}`)
      .then((v) => live && setState({ contacts: v.profile }))
      .catch(() => live && setState("error"));
    return () => {
      live = false;
    };
  }, [id]);

  if (state === "loading") {
    return (
      <div className="space-y-2" aria-busy aria-label="Loading contact details">
        <Skeleton className="mx-auto h-4 w-40" />
        <div className="grid gap-2 sm:grid-cols-2">
          <Skeleton className="h-14" />
          <Skeleton className="h-14" />
        </div>
      </div>
    );
  }
  if (state === "error") {
    return <p className="text-sm text-muted-foreground">See {first}&apos;s profile for contact details.</p>;
  }
  if (!hasContacts(state.contacts)) {
    return <p className="text-sm text-muted-foreground">{first} has no contact details yet.</p>;
  }
  return (
    <div className="space-y-2 text-left">
      <p className="text-center text-sm font-medium">Reach {first}</p>
      <ContactLinks contacts={state.contacts} className="sm:grid-cols-1" />
    </div>
  );
}

/** "It's a match!" with confetti and how to reach them. Chat is coming later. */
export function MatchDialog({ match, onClose }: { match: MatchInfo | null; onClose: () => void }) {
  return (
    <Dialog open={match !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="overflow-visible text-center sm:max-w-sm">
        {match && <Confetti key={`confetti-${match.id}`} />}
        <DialogHeader className="items-center">
          <motion.div
            initial={{ scale: 0.4, rotate: -12 }}
            animate={{ scale: 1, rotate: 0 }}
            transition={{ type: "spring", stiffness: 260, damping: 14 }}
            className="text-5xl"
          >
            💘
          </motion.div>
          <DialogTitle className="text-2xl">It&apos;s a match!</DialogTitle>
          <DialogDescription>You and {match?.name} both shot your shot.</DialogDescription>
        </DialogHeader>
        {match?.photo && (
          <Image
            src={match.photo}
            alt={match.name}
            width={112}
            height={112}
            unoptimized
            className={`mx-auto size-28 rounded-full object-cover ring-4 ring-primary/30 ${match.blurred ? "blur-sm" : ""}`}
          />
        )}
        {match && <MatchContacts key={`contacts-${match.id}`} id={match.id} first={match.name.split(" ")[0]} />}
        {match?.matchId && (
          <Link href={`/chats/${match.matchId}`} onClick={onClose} className={buttonVariants({ className: "w-full" })}>
            <MessageCircle /> Send {match.name.split(" ")[0]} a message
          </Link>
        )}
        {match && (
          <Link href={`/u/${match.id}`} onClick={onClose} className={buttonVariants({ variant: "outline", className: "w-full" })}>
            See {match.name.split(" ")[0]}&apos;s profile
          </Link>
        )}
      </DialogContent>
    </Dialog>
  );
}
