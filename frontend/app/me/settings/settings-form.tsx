"use client";

import { ArrowLeftIcon, CheckIcon, GhostIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { FadeIn } from "@/components/motion/fade-in";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { api, errorText } from "@/lib/client-api";
import {
  HIDE_CAMPUS_LABELS,
  VISIBILITY_LABELS,
  type HideCampus,
  type MyProfile,
  type Visibility,
} from "@/lib/profile";
import { cn } from "@/lib/utils";

type Settings = MyProfile["settings"];
type Key = keyof Settings;

/** Every change saves at once (optimistic), with a spinner on that row and a toast. */
export function SettingsForm({
  initial,
  phone,
  area,
  hasSocial,
}: {
  initial: Settings;
  phone: string | null;
  area: string | null;
  /** Any of WhatsApp, Instagram, Telegram, Snapchat filled. */
  hasSocial: boolean;
}) {
  const [settings, setSettings] = useState(initial);
  const [saving, setSaving] = useState<Key | null>(null);

  async function change<K extends Key>(key: K, value: Settings[K], ok: string) {
    const before = settings;
    setSettings((s) => ({ ...s, [key]: value }));
    setSaving(key);
    try {
      const next = await api<MyProfile>("/me/settings", { method: "PATCH", body: { [key]: value } });
      setSettings(next.settings);
      toast.success(ok);
    } catch (err) {
      setSettings(before);
      toast.error(errorText(err));
    } finally {
      setSaving(null);
    }
  }

  const visRow = (key: "phoneVisibility" | "emailVisibility" | "socialVisibility" | "areaVisibility", title: string, note?: string) => (
    <div className="space-y-2">
      <div className="flex items-center gap-2 text-sm font-medium">
        {title}
        {saving === key && <Spinner className="size-3.5" />}
      </div>
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
      <RadioGroup
        value={settings[key]}
        onValueChange={(v) => change(key, v as Visibility, `${title} is now visible to: ${VISIBILITY_LABELS[v as Visibility].label.toLowerCase()}.`)}
        disabled={saving !== null}
        className="grid gap-2 sm:grid-cols-3"
        aria-label={title}
      >
        {(Object.keys(VISIBILITY_LABELS) as Visibility[]).map((v) => (
          <Choice
            key={v}
            value={v}
            checked={settings[key] === v}
            label={VISIBILITY_LABELS[v].label}
            hint={key !== "areaVisibility" && v === "only_me" ? "Nobody besides my matches" : VISIBILITY_LABELS[v].hint}
          />
        ))}
      </RadioGroup>
    </div>
  );

  return (
    <FadeIn className="space-y-6">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold">Privacy</h1>
          <p className="text-sm text-muted-foreground">Safe by default. Nothing here is shared unless you say so.</p>
        </div>
        <Link href="/onboarding" className={buttonVariants({ variant: "ghost", size: "sm" })}>
          <ArrowLeftIcon /> Ring
        </Link>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Who sees what</CardTitle>
          <CardDescription>Your name, age, university, division and district are always shown. These are not.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <p className="rounded-lg bg-muted/60 p-3 text-sm">
            💘 Phone, email and social handles: <span className="font-medium">your matches always see these. This decides who else can.</span>
          </p>
          {visRow("phoneVisibility", "Phone", phone ? undefined : "You haven't added a phone number yet.")}
          {visRow("emailVisibility", "Email")}
          {visRow(
            "socialVisibility",
            "Social handles",
            hasSocial ? "WhatsApp, Instagram, Telegram and Snapchat." : "You haven't added WhatsApp, Instagram, Telegram or Snapchat yet.",
          )}
          {visRow("areaVisibility", "Area", area ? `"${area}"` : "You haven't added an area yet.")}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <GhostIcon className="size-5" /> Ghost mode
          </CardTitle>
          <CardDescription>Exam season? Pause your profile: you disappear from lists and search. Your matches and chats stay.</CardDescription>
        </CardHeader>
        <CardContent>
          <label className="flex cursor-pointer items-center justify-between gap-4 rounded-lg border p-3">
            <span className="text-sm">
              <span className="block font-medium">{settings.paused ? "Paused: you're invisible 👻" : "Visible"}</span>
              <span className="block text-xs text-muted-foreground">
                {settings.paused ? "Only your matches can open your profile." : "Verified students can find you."}
              </span>
            </span>
            <span className="flex items-center gap-2">
              {saving === "paused" && <Spinner className="size-3.5" />}
              <Switch
                checked={settings.paused}
                disabled={saving !== null}
                onCheckedChange={(v) => change("paused", v, v ? "Ghost mode on. Good luck with exams! 📚" : "You're back! Cupid missed you. 💘")}
              />
            </span>
          </label>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            Hide my campus {saving === "hideCampus" && <Spinner className="size-3.5" />}
          </CardTitle>
          <CardDescription>Avoid awkward lab partners. Works both ways: they won&apos;t see you, and you won&apos;t see them.</CardDescription>
        </CardHeader>
        <CardContent>
          <RadioGroup
            value={settings.hideCampus}
            onValueChange={(v) => change("hideCampus", v as HideCampus, v === "off" ? "Campus is visible again." : `Hidden from ${HIDE_CAMPUS_LABELS[v as HideCampus].label.toLowerCase()}.`)}
            disabled={saving !== null}
            className="grid gap-2 sm:grid-cols-3"
            aria-label="Hide my campus"
          >
            {(Object.keys(HIDE_CAMPUS_LABELS) as HideCampus[]).map((v) => (
              <Choice key={v} value={v} checked={settings.hideCampus === v} label={HIDE_CAMPUS_LABELS[v].label} hint={HIDE_CAMPUS_LABELS[v].hint} />
            ))}
          </RadioGroup>
        </CardContent>
      </Card>
    </FadeIn>
  );
}

function Choice({ value, checked, label, hint }: { value: string; checked: boolean; label: string; hint: string }) {
  return (
    <label className={cn("flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors hover:bg-muted/50", checked && "border-primary bg-primary/5")}>
      <RadioGroupItem value={value} className="mt-0.5" />
      <span className="min-w-0">
        <span className="flex items-center gap-1 text-sm font-medium">
          {label} {checked && <CheckIcon className="size-3.5 text-primary" />}
        </span>
        <span className="block text-xs text-muted-foreground">{hint}</span>
      </span>
    </label>
  );
}
