"use client";

import { FileTextIcon, SparklesIcon, XIcon } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Progress } from "@/components/ui/progress";
import { Spinner } from "@/components/ui/spinner";
import { api, errorText } from "@/lib/client-api";
import type { Completion, MyProfile, PdfImport, Photo } from "@/lib/profile";
import { uploadToCloudinary, type Signed } from "./photo-grid";

const MAX_BYTES = 5 * 1024 * 1024;

/** The suggestions a profile can take. Email and date of birth are on the account and can't change here. */
const FIELDS = ["name", "phone", "department", "profession", "hobbies", "bio"] as const;
type FieldKey = (typeof FIELDS)[number];
const LABELS: Record<FieldKey, string> = {
  name: "Name",
  phone: "Phone",
  department: "Department",
  profession: "Profession",
  hobbies: "Hobbies",
  bio: "Bio",
};

type Stage =
  | { step: "idle" }
  | { step: "uploading"; name: string; progress: number }
  | { step: "reading"; name: string; id: string; method: PdfImport["method"] }
  | { step: "review"; result: PdfImport };

const show = (v: string | string[] | null | undefined) => (Array.isArray(v) ? v.join(", ") : (v ?? ""));

/**
 * "Autofill from your CV": the PDF goes straight to Cloudinary, the worker reads it (text layer,
 * or OCR for a scan), and the user ticks which suggestions to keep. Nothing changes until "Use".
 */
export function CvAutofill({ profile, onApplied }: { profile: MyProfile; onApplied: (patch: Partial<MyProfile>) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [stage, setStage] = useState<Stage>({ step: "idle" });
  const [picked, setPicked] = useState<Set<FieldKey>>(new Set());
  const [takePhoto, setTakePhoto] = useState(true);
  const [applying, setApplying] = useState(false);

  // While the worker reads: ask every 1.5 s, for at most 2 minutes.
  const readingId = stage.step === "reading" ? stage.id : null;
  useEffect(() => {
    if (!readingId) return;
    let stop = false;
    const started = Date.now();
    async function poll() {
      while (!stop) {
        await new Promise((r) => setTimeout(r, 1500));
        if (stop) return;
        try {
          const r = await api<PdfImport>(`/me/imports/${readingId}`);
          if (stop) return;
          if (r.status === "done") return review(r);
          if (r.status === "failed") {
            toast.error(r.error ?? "We could not read that PDF.");
            return setStage({ step: "idle" });
          }
          setStage((s) => (s.step === "reading" ? { ...s, method: r.method } : s));
        } catch (err) {
          if (stop) return;
          toast.error(errorText(err));
          return setStage({ step: "idle" });
        }
        if (Date.now() - started > 120_000) {
          toast.error("Reading is taking too long. Please try again in a few minutes.");
          return setStage({ step: "idle" });
        }
      }
    }
    poll();
    return () => {
      stop = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readingId]);

  /** Tick every suggestion that differs from the profile and that the profile is missing. */
  function review(result: PdfImport) {
    const differs = FIELDS.filter((k) => result.fields[k] !== undefined && show(result.fields[k]) !== show(profile[k]));
    setPicked(new Set(differs.filter((k) => !show(profile[k]))));
    setTakePhoto(!!result.photo && profile.photos.length < 5);
    setStage({ step: "review", result });
  }

  async function pick(file: File | undefined) {
    if (!file) return;
    if (file.type !== "application/pdf") return toast.error("Please choose a PDF.");
    if (file.size > MAX_BYTES) return toast.error("That PDF is over 5 MB. Try a smaller one.");
    setStage({ step: "uploading", name: file.name, progress: 0 });
    try {
      const signed = await api<Signed>("/uploads/sign", { method: "POST", body: { kind: "pdf" } });
      const up = await uploadToCloudinary(signed, file, (p) =>
        setStage((s) => (s.step === "uploading" ? { ...s, progress: p } : s)),
      );
      const imp = await api<PdfImport>("/uploads/confirm", {
        method: "POST",
        body: { publicId: up.public_id, version: up.version, signature: up.signature },
      });
      if (imp.status === "done") review(imp);
      else setStage({ step: "reading", name: file.name, id: imp.id, method: imp.method });
    } catch (err) {
      toast.error(err instanceof Error && !("status" in err) ? err.message : errorText(err));
      setStage({ step: "idle" });
    }
  }

  async function apply(result: PdfImport) {
    setApplying(true);
    try {
      let patch: Partial<MyProfile> = {};
      const body = Object.fromEntries([...picked].map((k) => [k, result.fields[k]]));
      if (Object.keys(body).length) patch = await api<MyProfile>("/me/profile", { method: "PATCH", body });
      if (takePhoto && result.photo) {
        const p = await api<{ photos: Photo[]; completion: Completion }>(`/me/photos/from-import/${result.id}`, { method: "POST" });
        patch = { ...patch, photos: p.photos, completion: p.completion };
      }
      onApplied(patch);
      toast.success("Filled in from your CV ✨ Check it over below.");
      setStage({ step: "idle" });
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setApplying(false);
    }
  }

  const toggle = (k: FieldKey) =>
    setPicked((s) => {
      const next = new Set(s);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <SparklesIcon className="size-4 text-primary" /> Autofill from your CV
        </CardTitle>
        <CardDescription>
          Upload a PDF (up to 5 MB, scans work too). We suggest; you choose what to keep. The PDF stays private.
        </CardDescription>
      </CardHeader>

      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={stage.step} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.18 }}>
          {stage.step === "idle" && (
            <CardFooter>
              <input ref={input} type="file" accept="application/pdf" hidden onChange={(e) => (pick(e.target.files?.[0]), (e.target.value = ""))} />
              <Button variant="outline" onClick={() => input.current?.click()}>
                <FileTextIcon /> Choose a PDF
              </Button>
            </CardFooter>
          )}

          {stage.step === "uploading" && (
            <CardContent className="space-y-2" aria-live="polite">
              <p className="truncate text-sm">Uploading {stage.name}…</p>
              <Progress value={stage.progress} />
            </CardContent>
          )}

          {stage.step === "reading" && (
            <CardContent className="flex items-center gap-3 text-sm" aria-live="polite">
              <Spinner />
              <span>
                {stage.method === "ocr"
                  ? "It's a scan, so we're reading it page by page. Up to a minute…"
                  : `Reading ${stage.name}…`}
              </span>
            </CardContent>
          )}

          {stage.step === "review" && (
            <Review
              result={stage.result}
              profile={profile}
              picked={picked}
              toggle={toggle}
              takePhoto={takePhoto}
              setTakePhoto={setTakePhoto}
              applying={applying}
              onApply={() => apply(stage.result)}
              onCancel={() => setStage({ step: "idle" })}
            />
          )}
        </motion.div>
      </AnimatePresence>
    </Card>
  );
}

function Review({
  result,
  profile,
  picked,
  toggle,
  takePhoto,
  setTakePhoto,
  applying,
  onApply,
  onCancel,
}: {
  result: PdfImport;
  profile: MyProfile;
  picked: Set<FieldKey>;
  toggle: (k: FieldKey) => void;
  takePhoto: boolean;
  setTakePhoto: (v: boolean) => void;
  applying: boolean;
  onApply: () => void;
  onCancel: () => void;
}) {
  const rows = FIELDS.filter((k) => result.fields[k] !== undefined && show(result.fields[k]) !== show(profile[k]));
  const photoFull = profile.photos.length >= 5;
  const nothing = !rows.length && !result.photo;
  const count = picked.size + (takePhoto && result.photo ? 1 : 0);

  return (
    <>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">
          {nothing
            ? "We read it, but found nothing new for your profile. Is it a CV?"
            : `Read ${result.pagesRead} page${result.pagesRead === 1 ? "" : "s"}${result.method === "ocr" ? " from a scan" : ""}. Tick what to keep.`}
        </p>
        <ul className="divide-y rounded-lg border">
          {rows.map((k) => {
            const id = `cv-${k}`;
            const now = show(profile[k]);
            return (
              <li key={k} className="flex items-start gap-3 p-3">
                <Checkbox id={id} checked={picked.has(k)} onCheckedChange={() => toggle(k)} className="mt-0.5" />
                <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer text-sm">
                  <span className="font-medium">{LABELS[k]}</span>
                  <span className="mt-0.5 block break-words">{show(result.fields[k])}</span>
                  {now && <span className="mt-0.5 block text-xs text-muted-foreground line-through">{now}</span>}
                </label>
              </li>
            );
          })}
          {result.photo && (
            <li className="flex items-center gap-3 p-3">
              <Checkbox id="cv-photo" checked={takePhoto} disabled={photoFull} onCheckedChange={(v) => setTakePhoto(v === true)} />
              <label htmlFor="cv-photo" className="flex flex-1 cursor-pointer items-center gap-3 text-sm">
                <Image src={result.photo.thumb} alt="Photo found on your CV" width={56} height={56} unoptimized className="size-14 rounded-md object-cover" />
                <span>
                  <span className="font-medium">Photo from your CV</span>
                  <span className="block text-xs text-muted-foreground">{photoFull ? "You already have 5 photos." : "Added after your other photos."}</span>
                </span>
              </label>
            </li>
          )}
        </ul>
      </CardContent>
      <CardFooter className="gap-2">
        <Button onClick={onApply} disabled={applying || count === 0}>
          {applying && <Spinner />} Use {count || ""} selected
        </Button>
        <Button variant="ghost" onClick={onCancel} disabled={applying}>
          <XIcon /> {nothing ? "Close" : "Discard"}
        </Button>
      </CardFooter>
    </>
  );
}
