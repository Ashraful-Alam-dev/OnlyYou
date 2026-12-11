"use client";

import { ArrowLeftIcon, XIcon } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ProfileRing } from "@/components/brand/profile-ring";
import { FadeIn } from "@/components/motion/fade-in";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { api, ApiError, errorText, fieldErrors } from "@/lib/client-api";
import {
  GENDER_LABELS,
  GROUP_LABELS,
  OBJECTIVES,
  SCOPE_LABELS,
  ringGroups,
  type Gender,
  type GroupKey,
  type LocationPriority,
  type LocationScope,
  type MyProfile,
  type Objective,
  type ProfileOptions,
} from "@/lib/profile";
import { cn } from "@/lib/utils";
import { CvAutofill } from "./cv-autofill";
import { PhotoGrid } from "./photo-grid";

/** 422 codes from PATCH /me/profile → the field to show them under. */
const CODE_FIELD: Record<string, string> = {
  district_needs_division: "district",
  district_not_in_division: "district",
  age_range: "ageMin",
  session: "session",
};

type Update = (patch: Partial<MyProfile>) => void;

/** One PATCH per section: pending button, inline field errors, a toast, the new ring. */
function useSave(onSaved: Update) {
  const [pending, setPending] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  /** Resolves to the saved profile, or null when it failed. */
  async function save(body: Record<string, unknown>, ok: string): Promise<MyProfile | null> {
    setPending(true);
    setErrors({});
    try {
      const next = await api<MyProfile>("/me/profile", { method: "PATCH", body });
      onSaved(next);
      toast.success(ok);
      return next;
    } catch (err) {
      const field = err instanceof ApiError && err.code ? CODE_FIELD[err.code] : undefined;
      setErrors(field ? { [field]: (err as ApiError).message } : fieldErrors(err));
      toast.error(errorText(err));
      return null;
    } finally {
      setPending(false);
    }
  }
  return { pending, errors, save, clear: (k: string) => setErrors((e) => ({ ...e, [k]: "" })) };
}

export function EditProfile({ initial, options }: { initial: MyProfile; options: ProfileOptions }) {
  const [profile, setProfile] = useState(initial);
  // Bumped when autofill changes the profile, so each section's form starts again from it.
  const [round, setRound] = useState(0);
  const update: Update = (patch) => setProfile((p) => ({ ...p, ...patch }));
  const autofilled: Update = (patch) => {
    update(patch);
    setRound((r) => r + 1);
  };
  const scoreOf = (key: GroupKey) => profile.completion.groups.find((g) => g.key === key)!;
  const jump = (key: string) => document.getElementById(key)?.scrollIntoView({ behavior: "smooth", block: "start" });

  // /me/edit#about from the ring: the page streams in after the browser tried to scroll, so do it again.
  useEffect(() => {
    const key = window.location.hash.slice(1);
    if (key) requestAnimationFrame(() => document.getElementById(key)?.scrollIntoView({ block: "start" }));
  }, []);

  return (
    <FadeIn className="space-y-6">
      <div className="flex items-center gap-4">
        <ProfileRing groups={ringGroups(profile.completion)} size={88} stroke={10} onSelect={jump} />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-2xl font-semibold">Edit profile</h1>
          <p className="text-sm text-muted-foreground">{profile.completion.rizz}</p>
        </div>
        <Link href="/onboarding" className={buttonVariants({ variant: "ghost", size: "sm" })}>
          <ArrowLeftIcon /> Ring
        </Link>
      </div>

      <CvAutofill profile={profile} onApplied={autofilled} />

      <Section id="photos" title="Photos" description="1 profile photo + up to 4 more. Drag to reorder; the first is your profile photo." score={scoreOf("photos")}>
        <PhotoGrid photos={profile.photos} onChange={update} />
      </Section>
      <IdentitySection key={`i${round}`} profile={profile} options={options} onSaved={update} score={scoreOf("identity")} />
      <AboutSection key={`a${round}`} profile={profile} onSaved={update} score={scoreOf("about")} />
      <WantsSection key={`w${round}`} profile={profile} onSaved={update} score={scoreOf("wants")} />
      <ContactSection key={`c${round}`} profile={profile} onSaved={update} score={scoreOf("contact")} />
    </FadeIn>
  );
}

// ---------- layout ----------

type Score = { score: number; max: number; missing: string[] };

function Section({
  id,
  title,
  description,
  score,
  children,
  onSubmit,
  pending,
}: {
  id: GroupKey;
  title?: string;
  description: string;
  score: Score;
  children: React.ReactNode;
  onSubmit?: () => void;
  pending?: boolean;
}) {
  const body = (
    <Card id={id} className="scroll-mt-20">
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <CardTitle>{title ?? GROUP_LABELS[id]}</CardTitle>
          <Badge variant={score.score === score.max ? "default" : "secondary"} className="tabular-nums">
            {score.score}/{score.max}
          </Badge>
        </div>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>{children}</CardContent>
      {onSubmit && (
        <CardFooter className="justify-end">
          <Button type="submit" disabled={pending} aria-busy={pending}>
            {pending && <Spinner />}
            {pending ? "Saving…" : "Save"}
          </Button>
        </CardFooter>
      )}
    </Card>
  );
  if (!onSubmit) return body;
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      {body}
    </form>
  );
}

type SectionProps = { profile: MyProfile; onSaved: Update; score: Score };

/** Text field state: "" in the input means "clear" for the api. */
const str = (v: string | null) => v ?? "";

function TextField({
  id,
  label,
  value,
  onChange,
  error,
  description,
  ...rest
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  error?: string;
  description?: string;
} & Omit<React.ComponentProps<"input">, "onChange" | "value">) {
  return (
    <Field data-invalid={!!error || undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input id={id} value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={!!error || undefined} {...rest} />
      {description && <FieldDescription>{description}</FieldDescription>}
      <FieldError>{error}</FieldError>
    </Field>
  );
}

// ---------- identity + address ----------

function IdentitySection({ profile, options, onSaved, score }: SectionProps & { options: ProfileOptions }) {
  const { pending, errors, save, clear } = useSave(onSaved);
  const [f, setF] = useState({
    name: profile.name,
    gender: profile.gender ?? "",
    department: str(profile.department),
    session: str(profile.session),
    division: profile.division ?? "",
    district: profile.district ?? "",
    area: str(profile.area),
  });
  const set = (k: keyof typeof f) => (v: string) => {
    setF((s) => ({ ...s, [k]: v, ...(k === "division" ? { district: "" } : {}) }));
    clear(k);
  };
  const districts = options.divisions.find((d) => d.key === f.division)?.districts ?? [];

  return (
    <Section
      id="identity"
      description="Who you are and roughly where you live. Your date of birth is never shown, only your age."
      score={score}
      pending={pending}
      onSubmit={() =>
        save(
          { ...f, gender: f.gender || null, division: f.division || null, district: f.district || null },
          "Saved. Nice to meet you properly. 🤝",
        )
      }
    >
      <FieldGroup className="grid gap-4 sm:grid-cols-2">
        <TextField id="name" label="Name" value={f.name} onChange={set("name")} error={errors.name} maxLength={60} autoComplete="name" />
        <Field>
          <FieldLabel htmlFor="age">Age</FieldLabel>
          <Input id="age" value={`${profile.age} (born ${profile.dob})`} disabled />
          <FieldDescription>Others only see {profile.age}.</FieldDescription>
        </Field>
        <Field data-invalid={!!errors.gender || undefined}>
          <FieldLabel htmlFor="gender">Gender</FieldLabel>
          <NativeSelect id="gender" className="w-full" value={f.gender} onChange={(e) => set("gender")(e.target.value)}>
            <NativeSelectOption value="">Choose…</NativeSelectOption>
            {(Object.keys(GENDER_LABELS) as Gender[]).map((g) => (
              <NativeSelectOption key={g} value={g}>
                {GENDER_LABELS[g]}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          <FieldError>{errors.gender}</FieldError>
        </Field>
        <Field>
          <FieldLabel htmlFor="university">University</FieldLabel>
          <Input id="university" value={profile.university?.name ?? "—"} disabled />
          <FieldDescription>From your email. It can&apos;t change.</FieldDescription>
        </Field>
        <TextField id="department" label="Department" value={f.department} onChange={set("department")} error={errors.department} maxLength={80} placeholder="CSE" />
        <TextField id="session" label="Session" value={f.session} onChange={set("session")} error={errors.session} maxLength={7} placeholder="2021-22" inputMode="numeric" />

        <Field data-invalid={!!errors.division || undefined}>
          <FieldLabel htmlFor="division">Division</FieldLabel>
          <NativeSelect id="division" className="w-full" value={f.division} onChange={(e) => set("division")(e.target.value)}>
            <NativeSelectOption value="">Choose…</NativeSelectOption>
            {options.divisions.map((d) => (
              <NativeSelectOption key={d.key} value={d.key}>
                {d.label}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          <FieldError>{errors.division}</FieldError>
        </Field>
        <Field data-invalid={!!errors.district || undefined}>
          <FieldLabel htmlFor="district">District</FieldLabel>
          <NativeSelect
            id="district"
            className="w-full"
            value={f.district}
            disabled={!f.division}
            onChange={(e) => set("district")(e.target.value)}
            aria-invalid={!!errors.district || undefined}
          >
            <NativeSelectOption value="">{f.division ? "Choose…" : "Pick a division first"}</NativeSelectOption>
            {districts.map((d) => (
              <NativeSelectOption key={d} value={d}>
                {d}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          <FieldError>{errors.district}</FieldError>
        </Field>
        <div className="sm:col-span-2">
          <TextField
            id="area"
            label="Area (optional)"
            value={f.area}
            onChange={set("area")}
            error={errors.area}
            maxLength={120}
            placeholder="Mirpur 10"
            description={`Division and district are public. The area is ${
              profile.settings.areaVisibility === "only_me" ? "only for you" : profile.settings.areaVisibility === "matches" ? "for your matches" : "public"
            } (change it in Privacy).`}
          />
        </div>
      </FieldGroup>
    </Section>
  );
}

// ---------- about ----------

function AboutSection({ profile, onSaved, score }: SectionProps) {
  const { pending, errors, save, clear } = useSave(onSaved);
  const [f, setF] = useState({
    profession: str(profile.profession),
    bio: str(profile.bio),
    lifeThoughts: str(profile.lifeThoughts),
  });
  const [hobbies, setHobbies] = useState(profile.hobbies);
  const set = (k: keyof typeof f) => (v: string) => {
    setF((s) => ({ ...s, [k]: v }));
    clear(k);
  };

  return (
    <Section
      id="about"
      description="The fun part. Be honest, be weird, be you."
      score={score}
      pending={pending}
      onSubmit={() => save({ ...f, hobbies }, "Saved. Your bio has main character energy. ✨")}
    >
      <FieldGroup>
        <TextField id="profession" label="Profession" value={f.profession} onChange={set("profession")} error={errors.profession} maxLength={80} placeholder="Student and part-time tutor" />
        <HobbyInput value={hobbies} onChange={setHobbies} error={errors.hobbies} />
        <Field data-invalid={!!errors.bio || undefined}>
          <FieldLabel htmlFor="bio">Bio</FieldLabel>
          <Textarea id="bio" value={f.bio} onChange={(e) => set("bio")(e.target.value)} maxLength={500} rows={3} placeholder="Canteen regular. I will judge you by your cha order." />
          <FieldDescription>{f.bio.length}/500 · 20+ characters fill the ring.</FieldDescription>
          <FieldError>{errors.bio}</FieldError>
        </Field>
        <Field data-invalid={!!errors.lifeThoughts || undefined}>
          <FieldLabel htmlFor="lifeThoughts">Random thoughts about life</FieldLabel>
          <Textarea id="lifeThoughts" value={f.lifeThoughts} onChange={(e) => set("lifeThoughts")(e.target.value)} maxLength={500} rows={2} placeholder="Life is a group project where nobody read the brief." />
          <FieldError>{errors.lifeThoughts}</FieldError>
        </Field>
      </FieldGroup>
    </Section>
  );
}

/** Tags: type and press Enter or comma; click × to remove. At most 15. */
function HobbyInput({
  value,
  onChange,
  error,
}: {
  value: string[];
  onChange: React.Dispatch<React.SetStateAction<string[]>>;
  error?: string;
}) {
  const [draft, setDraft] = useState("");
  // Functional update: fast typing can fire several commas before React re-renders.
  const commit = (parts: string[]) =>
    onChange((prev) => {
      const next = [...prev];
      for (const p of parts) {
        const t = p.trim().replace(/\s+/g, " ").slice(0, 30);
        if (t && next.length < 15 && !next.some((h) => h.toLowerCase() === t.toLowerCase())) next.push(t);
      }
      return next;
    });
  const flush = () => {
    commit([draft]);
    setDraft("");
  };
  return (
    <Field data-invalid={!!error || undefined}>
      <FieldLabel htmlFor="hobby">Hobbies</FieldLabel>
      <div className="flex flex-wrap gap-1.5">
        {value.map((h) => (
          <Badge key={h} variant="secondary" className="gap-1 pr-1">
            {h}
            <button type="button" onClick={() => onChange((prev) => prev.filter((x) => x !== h))} aria-label={`Remove ${h}`} className="rounded-full p-0.5 hover:bg-foreground/10">
              <XIcon className="size-3" />
            </button>
          </Badge>
        ))}
      </div>
      <Input
        id="hobby"
        value={draft}
        disabled={value.length >= 15}
        placeholder={value.length >= 15 ? "That's 15. Impressive." : "football, tong cha, poetry… (Enter to add)"}
        onChange={(e) => {
          const parts = e.target.value.split(",");
          setDraft(parts.pop() ?? "");
          if (parts.length) commit(parts);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            flush();
          }
        }}
        onBlur={flush}
        maxLength={31}
      />
      <FieldDescription>{value.length}/15 · 3 or more fill the ring.</FieldDescription>
      <FieldError>{error}</FieldError>
    </Field>
  );
}

// ---------- what I want ----------

function WantsSection({ profile, onSaved, score }: SectionProps) {
  const { pending, errors, save, clear } = useSave(onSaved);
  const [objective, setObjective] = useState<Objective | "">(profile.objective ?? "");
  const [interestedIn, setInterestedIn] = useState<Gender[]>(profile.interestedIn);
  const [ages, setAges] = useState({ ageMin: String(profile.ageMin), ageMax: String(profile.ageMax) });
  const [partnerPreferences, setPrefs] = useState(str(profile.partnerPreferences));
  const [locationScope, setScope] = useState<LocationScope>(profile.locationScope);
  const [locationPriority, setPriority] = useState<LocationPriority>(profile.locationPriority);
  const toggle = (g: Gender) => setInterestedIn((s) => (s.includes(g) ? s.filter((x) => x !== g) : [...s, g]));

  return (
    <Section
      id="wants"
      description="Cupid needs a brief. Where you live counts first: people near you come up first."
      score={score}
      pending={pending}
      onSubmit={() =>
        save(
          {
            objective: objective || null,
            interestedIn,
            ageMin: Number(ages.ageMin),
            ageMax: Number(ages.ageMax),
            partnerPreferences,
            locationScope,
            locationPriority,
          },
          "Saved. Cupid has updated his notes. 🏹",
        )
      }
    >
      <FieldGroup>
        <Field>
          <FieldLabel>Looking for</FieldLabel>
          <RadioGroup value={objective} onValueChange={(v) => setObjective(v as Objective)} className="grid gap-2 sm:grid-cols-3">
            {OBJECTIVES.map((o) => (
              <label
                key={o.key}
                className={cn(
                  "flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors hover:bg-muted/50",
                  objective === o.key && "border-primary bg-primary/5",
                )}
              >
                <RadioGroupItem value={o.key} className="mt-0.5" />
                <span>
                  <span className="block text-sm font-medium">
                    {o.emoji} {o.label}
                  </span>
                  <span className="block text-xs text-muted-foreground">{o.hint}</span>
                </span>
              </label>
            ))}
          </RadioGroup>
        </Field>

        <Field data-invalid={!!errors.interestedIn || undefined}>
          <FieldLabel>Interested in</FieldLabel>
          <div className="flex flex-wrap gap-2">
            {(Object.keys(GENDER_LABELS) as Gender[]).map((g) => (
              <Button key={g} type="button" size="sm" variant={interestedIn.includes(g) ? "default" : "outline"} aria-pressed={interestedIn.includes(g)} onClick={() => toggle(g)}>
                {GENDER_LABELS[g]}
              </Button>
            ))}
          </div>
          <FieldError>{errors.interestedIn}</FieldError>
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          {(["ageMin", "ageMax"] as const).map((k) => (
            <TextField
              key={k}
              id={k}
              type="number"
              min={18}
              max={60}
              label={k === "ageMin" ? "Youngest" : "Oldest"}
              value={ages[k]}
              onChange={(v) => {
                setAges((a) => ({ ...a, [k]: v }));
                clear(k);
              }}
              error={errors[k]}
            />
          ))}
        </div>

        <Field data-invalid={!!errors.partnerPreferences || undefined}>
          <FieldLabel htmlFor="prefs">Anything else about your partner</FieldLabel>
          <Textarea id="prefs" rows={2} maxLength={500} value={partnerPreferences} onChange={(e) => setPrefs(e.target.value)} placeholder="Calm, honest and loves tea as much as I do." />
          <FieldError>{errors.partnerPreferences}</FieldError>
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="scope">Where should they live?</FieldLabel>
            <NativeSelect id="scope" className="w-full" value={locationScope} onChange={(e) => setScope(e.target.value as LocationScope)}>
              {(Object.keys(SCOPE_LABELS) as LocationScope[]).map((s) => (
                <NativeSelectOption key={s} value={s}>
                  {SCOPE_LABELS[s]}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          <Field>
            <FieldLabel>How strict?</FieldLabel>
            <RadioGroup value={locationPriority} onValueChange={(v) => setPriority(v as LocationPriority)} className="gap-1.5">
              <label className="flex cursor-pointer items-center gap-2 text-sm">
                <RadioGroupItem value="high" /> Near first, but show me everyone
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-sm">
                <RadioGroupItem value="must" /> Only show me people there
              </label>
            </RadioGroup>
          </Field>
        </div>
      </FieldGroup>
    </Section>
  );
}

// ---------- contact ----------

const SOCIALS = [
  { key: "whatsapp", label: "WhatsApp", placeholder: "+8801712345678", type: "tel", inputMode: "tel" },
  { key: "instagram", label: "Instagram", placeholder: "@username" },
  { key: "telegram", label: "Telegram", placeholder: "@username" },
  { key: "snapchat", label: "Snapchat", placeholder: "@username" },
] as const;
type SocialKey = (typeof SOCIALS)[number]["key"];

function ContactSection({ profile, onSaved, score }: SectionProps) {
  const { pending, errors, save, clear } = useSave(onSaved);
  const [phone, setPhone] = useState(str(profile.phone));
  const [social, setSocial] = useState<Record<SocialKey, string>>({
    whatsapp: str(profile.whatsapp),
    instagram: str(profile.instagram),
    telegram: str(profile.telegram),
    snapchat: str(profile.snapchat),
  });
  // Matches always see contact details; the privacy setting only decides who else does.
  const alsoEveryone = (v: string) => (v === "everyone" ? ", and so does everyone else" : "");
  return (
    <Section
      id="contact"
      description="When you match, you both see each other's contact details. That's how you get in touch for now (chat is coming soon)."
      score={score}
      pending={pending}
      onSubmit={async () => {
        const next = await save({ phone, ...social }, "Saved. Your details are safe with us. 🔒");
        // The api tidies what was typed (+880…, no @, links → usernames): show its version.
        if (next) {
          setPhone(str(next.phone));
          setSocial({ whatsapp: str(next.whatsapp), instagram: str(next.instagram), telegram: str(next.telegram), snapchat: str(next.snapchat) });
        }
      }}
    >
      <FieldGroup className="grid gap-4 sm:grid-cols-2">
        <TextField
          id="phone"
          label="Phone"
          type="tel"
          inputMode="numeric"
          autoComplete="tel-national"
          placeholder="01712345678"
          value={phone}
          onChange={(v) => {
            setPhone(v);
            clear("phone");
          }}
          error={errors.phone}
          description={`Your matches always see it${alsoEveryone(profile.settings.phoneVisibility)}.`}
        />
        <Field>
          <FieldLabel htmlFor="email">University email</FieldLabel>
          <Input id="email" value={profile.email} disabled />
          <FieldDescription>Verified ✓ · your matches always see it{alsoEveryone(profile.settings.emailVisibility)}.</FieldDescription>
        </Field>
        {SOCIALS.map((s) => (
          <TextField
            key={s.key}
            id={s.key}
            label={`${s.label} (optional)`}
            placeholder={s.placeholder}
            type={"type" in s ? s.type : "text"}
            inputMode={"inputMode" in s ? s.inputMode : undefined}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            maxLength={s.key === "whatsapp" ? 20 : 100}
            value={social[s.key]}
            onChange={(v) => {
              setSocial((f) => ({ ...f, [s.key]: v }));
              clear(s.key);
            }}
            error={errors[s.key]}
          />
        ))}
      </FieldGroup>
      <p className="mt-3 text-xs text-muted-foreground">
        Usernames or profile links both work. Your matches always see these{alsoEveryone(profile.settings.socialVisibility)}.
      </p>
      <Link href="/me/settings" className={buttonVariants({ variant: "link", className: "mt-1 px-0" })}>
        Change who else sees these →
      </Link>
    </Section>
  );
}
