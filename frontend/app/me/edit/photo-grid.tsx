"use client";

import { AlertCircleIcon, ChevronLeftIcon, ChevronRightIcon, ImagePlusIcon, RotateCwIcon, StarIcon, Trash2Icon, UploadIcon, XIcon } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { api, errorText } from "@/lib/client-api";
import type { Completion, MyProfile, Photo } from "@/lib/profile";
import { cn } from "@/lib/utils";

const MAX = 5;
const MAX_BYTES = 5 * 1024 * 1024;
const TYPES = ["image/jpeg", "image/png", "image/webp"];

export type Signed = { uploadUrl: string; fields: Record<string, string>; publicId: string };
export type Uploaded = { public_id: string; version: number; signature: string };
/**
 * One file of a batch: waiting for a slot, on its way to Cloudinary, being checked by the server
 * (a background job), or failed (stays, with Retry).
 */
type Uploading = {
  key: string;
  file: File;
  preview: string;
  progress: number;
  status: "queued" | "uploading" | "processing" | "failed";
  error?: string;
};
/** How many files go up at the same time; the rest wait their turn. */
const PARALLEL = 3;

type PhotoDone = { photos: Photo[]; completion: Completion };
/** POST /uploads/confirm and GET /uploads/:id/status for a photo. */
type PhotoStatus =
  | ({ status: "ready"; uploadId: string } & PhotoDone)
  | { status: "processing" | "pending"; uploadId: string }
  | { status: "failed"; uploadId: string; code: string; message: string };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The server checks and attaches each photo in a background job; ask how it went until it is
 * ready or failed. Starts quick (most photos take well under a second) and slows down.
 */
async function waitForPhoto(uploadId: string): Promise<PhotoDone> {
  const until = Date.now() + 90_000;
  for (let delay = 500; Date.now() < until; delay = Math.min(delay * 1.5, 3000)) {
    await sleep(delay);
    const s = await api<PhotoStatus>(`/uploads/${uploadId}/status`);
    if (s.status === "ready") return s;
    if (s.status === "failed") throw new Error(s.message);
  }
  throw new Error("This is taking too long. Try again.");
}

/**
 * Sends the file straight to Cloudinary with the signed fields (it never passes through our
 * servers, D-004). XMLHttpRequest instead of fetch because only XHR reports upload progress.
 */
export function uploadToCloudinary(signed: Signed, file: File, onProgress: (p: number) => void): Promise<Uploaded> {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    for (const [k, v] of Object.entries(signed.fields)) form.append(k, v);
    form.append("file", file);
    const xhr = new XMLHttpRequest();
    xhr.open("POST", signed.uploadUrl);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => {
      let body: { error?: { message?: string } } & Partial<Uploaded> = {};
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        /* not JSON */
      }
      if (xhr.status >= 200 && xhr.status < 300 && body.public_id) resolve(body as Uploaded);
      else reject(new Error(body.error?.message ?? "Upload failed. Try again."));
    };
    xhr.onerror = () => reject(new Error("Can't connect. Check your internet."));
    xhr.send(form);
  });
}

export function PhotoGrid({ photos, onChange }: { photos: Photo[]; onChange: (patch: Partial<MyProfile>) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState<Uploading[]>([]);
  const [busy, setBusy] = useState<string | null>(null); // photo id being deleted, or "order"
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropping, setDropping] = useState(false);
  const free = MAX - photos.length - uploading.length;
  const batchActive = uploading.some((u) => u.status !== "failed");
  // Latest photos, for the "don't apply an older answer" check inside async callbacks.
  const photosRef = useRef(photos);
  useEffect(() => {
    photosRef.current = photos;
  }, [photos]);
  const batch = useRef({ added: 0, failed: 0 });

  const patch = (key: string, p: Partial<Uploading>) => setUploading((u) => u.map((x) => (x.key === key ? { ...x, ...p } : x)));

  async function uploadOne(item: Uploading) {
    patch(item.key, { status: "uploading", progress: 0, error: undefined });
    try {
      const signed = await api<Signed>("/uploads/sign", { method: "POST", body: { kind: "photo" } });
      const up = await uploadToCloudinary(signed, item.file, (progress) => patch(item.key, { progress }));
      const confirmed = await api<PhotoStatus>("/uploads/confirm", {
        method: "POST",
        body: { publicId: up.public_id, version: up.version, signature: up.signature },
      });
      if (confirmed.status === "failed") throw new Error(confirmed.message);
      let done: PhotoDone;
      if (confirmed.status === "ready") done = confirmed;
      else {
        // On Cloudinary already; the server checks and attaches it in a background job.
        patch(item.key, { status: "processing", progress: 100 });
        done = await waitForPhoto(confirmed.uploadId);
      }
      // Parallel confirms can answer out of order. Photos only grow during a batch (delete and
      // reorder wait), so an answer with fewer photos than we show is older: keep ours.
      if (done.photos.length >= photosRef.current.length) {
        photosRef.current = done.photos;
        onChange({ photos: done.photos, completion: done.completion });
      }
      batch.current.added++;
      setUploading((u) => u.filter((x) => x.key !== item.key));
      URL.revokeObjectURL(item.preview);
    } catch (err) {
      batch.current.failed++;
      patch(item.key, { status: "failed", error: err instanceof Error && !("status" in err) ? err.message : errorText(err) });
    }
  }

  // The queue: at most PARALLEL in flight; each one that finishes starts the next.
  const queue = useRef<Uploading[]>([]);
  const running = useRef(0);
  const pump = () => {
    while (running.current < PARALLEL && queue.current.length) {
      const item = queue.current.shift()!;
      running.current++;
      void uploadOne(item).finally(() => {
        running.current--;
        pump();
      });
    }
    // One toast for the whole batch, once nothing is waiting or in flight.
    if (running.current === 0 && queue.current.length === 0 && batch.current.added + batch.current.failed > 0) {
      const { added, failed } = batch.current;
      batch.current = { added: 0, failed: 0 };
      if (failed === 0) toast.success(added === 1 ? "Photo added." : `${added} photos added.`);
      else if (added === 0) toast.error(failed === 1 ? "That photo didn't upload." : `${failed} photos didn't upload.`, { description: "Tap Retry on the photo." });
      else toast.warning(`${added} added, ${failed} didn't upload.`, { description: "Tap Retry on the ones that failed." });
    }
  };
  const enqueue = (items: Uploading[]) => {
    queue.current.push(...items);
    pump();
  };
  const retry = (u: Uploading) => {
    const item = { ...u, status: "queued" as const, progress: 0, error: undefined };
    patch(u.key, item);
    enqueue([item]);
  };

  function pick(files: FileList | File[] | null) {
    const list = Array.from(files ?? []);
    if (input.current) input.current.value = "";
    if (list.length === 0) return;
    const bad = list.filter((f) => !TYPES.includes(f.type) || f.size > MAX_BYTES);
    for (const f of bad) toast.error(!TYPES.includes(f.type) ? `${f.name}: use JPG, PNG or WebP.` : `${f.name} is over 5 MB.`);
    const good = list.filter((f) => !bad.includes(f));
    if (good.length > free) toast.info(`Only ${Math.max(0, free)} more ${free === 1 ? "photo fits" : "photos fit"}. The rest were skipped.`);
    const items = good.slice(0, Math.max(0, free)).map(
      (file): Uploading => ({ key: crypto.randomUUID(), file, preview: URL.createObjectURL(file), progress: 0, status: "queued" }),
    );
    if (items.length) {
      setUploading((u) => [...u, ...items]);
      enqueue(items);
    }
  }

  const discard = (key: string) =>
    setUploading((u) => {
      const gone = u.find((x) => x.key === key);
      if (gone) URL.revokeObjectURL(gone.preview);
      return u.filter((x) => x.key !== key);
    });

  // Files dragged in from the desktop (not a photo tile being reordered).
  const isFileDrag = (e: React.DragEvent) => e.dataTransfer.types.includes("Files");
  const dropProps = {
    onDragOver: (e: React.DragEvent) => {
      if (!isFileDrag(e) || free <= 0) return;
      e.preventDefault();
      setDropping(true);
    },
    onDragLeave: (e: React.DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropping(false);
    },
    onDrop: (e: React.DragEvent) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      setDropping(false);
      pick(Array.from(e.dataTransfer.files));
    },
  };

  async function reorder(ids: string[]) {
    const before = photos;
    const byId = new Map(photos.map((p) => [p.id, p]));
    // Optimistic: show the new order at once, put the old one back if the api refuses.
    onChange({ photos: ids.map((id, position) => ({ ...byId.get(id)!, position })) });
    setBusy("order");
    try {
      const next = await api<MyProfile>("/me/photos/order", { method: "PUT", body: { ids } });
      onChange({ photos: next.photos, completion: next.completion });
    } catch (err) {
      onChange({ photos: before });
      toast.error(errorText(err));
    } finally {
      setBusy(null);
    }
  }

  const move = (id: string, to: number) => {
    if (batchActive) return;
    const ids = photos.map((p) => p.id).filter((x) => x !== id);
    ids.splice(Math.max(0, Math.min(to, ids.length)), 0, id);
    if (ids.join() !== photos.map((p) => p.id).join()) reorder(ids);
  };

  async function remove(id: string) {
    if (batchActive) return;
    setBusy(id);
    try {
      const next = await api<MyProfile>(`/me/photos/${id}`, { method: "DELETE" });
      onChange({ photos: next.photos, completion: next.completion });
      toast.success("Photo deleted.");
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-3">
      <div
        {...dropProps}
        className={cn(
          "relative grid grid-cols-3 gap-3 rounded-xl transition-colors sm:grid-cols-5",
          dropping && "bg-primary/5 outline-2 outline-offset-4 outline-dashed outline-primary",
        )}
      >
        {dropping && (
          <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center rounded-xl bg-background/70 backdrop-blur-[1px]">
            <span className="flex items-center gap-2 text-sm font-medium text-primary">
              <UploadIcon className="size-4" /> Drop to add {free === 1 ? "1 photo" : `up to ${free} photos`}
            </span>
          </div>
        )}
        <AnimatePresence initial={false}>
          {photos.map((p, i) => (
            <motion.div
              key={p.id}
              layout
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: dragId === p.id ? 0.4 : 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9 }}
              transition={{ duration: 0.2 }}
              className={cn("group relative aspect-square overflow-hidden rounded-lg border bg-muted", i === 0 && "ring-2 ring-primary ring-offset-2 ring-offset-background")}
            >
              <div
                draggable={busy === null && !batchActive}
                onDragStart={() => setDragId(p.id)}
                onDragEnd={() => setDragId(null)}
                onDragOver={(e) => !isFileDrag(e) && e.preventDefault()}
                onDrop={(e) => {
                  if (isFileDrag(e)) return; // bubbles to the grid's file drop
                  e.preventDefault();
                  if (dragId && dragId !== p.id) move(dragId, i);
                  setDragId(null);
                }}
                className="absolute inset-0 cursor-grab active:cursor-grabbing"
              >
                {/* Behind the image: visible until the photo paints over it (no onLoad race). */}
                <Skeleton className="absolute inset-0 rounded-none" />
                {/* unoptimized: the signed private URL goes straight to the browser, never through our image cache */}
                <Image
                  src={p.thumb}
                  alt={i === 0 ? "Profile photo" : `Photo ${i + 1}`}
                  fill
                  unoptimized
                  sizes="160px"
                  draggable={false}
                  className="object-cover"
                />
              </div>
              {i === 0 && (
                <span className="pointer-events-none absolute top-1.5 left-1.5 rounded-full bg-primary px-2 py-0.5 text-[10px] font-medium text-primary-foreground">
                  Profile
                </span>
              )}
              <div className="absolute inset-x-0 bottom-0 flex justify-between gap-0.5 bg-gradient-to-t from-black/60 to-transparent p-1 opacity-100 transition-opacity sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100">
                <div className="flex gap-0.5">
                  {i > 0 && (
                    <TileButton label="Move left" onClick={() => move(p.id, i - 1)} disabled={busy !== null || batchActive}>
                      <ChevronLeftIcon />
                    </TileButton>
                  )}
                  {i < photos.length - 1 && (
                    <TileButton label="Move right" onClick={() => move(p.id, i + 1)} disabled={busy !== null || batchActive}>
                      <ChevronRightIcon />
                    </TileButton>
                  )}
                  {i > 0 && (
                    <TileButton label="Make profile photo" onClick={() => move(p.id, 0)} disabled={busy !== null || batchActive}>
                      <StarIcon />
                    </TileButton>
                  )}
                </div>
                <TileButton label="Delete photo" onClick={() => remove(p.id)} disabled={busy !== null || batchActive}>
                  {busy === p.id ? <Spinner /> : <Trash2Icon />}
                </TileButton>
              </div>
            </motion.div>
          ))}

          {uploading.map((u) => (
            <motion.div
              key={u.key}
              layout
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0 }}
              className={cn("relative aspect-square overflow-hidden rounded-lg border", u.status === "failed" && "border-destructive")}
              aria-busy={u.status !== "failed"}
              aria-label={
                u.status === "failed"
                  ? `Upload failed: ${u.error}`
                  : u.status === "queued"
                    ? "Waiting to upload"
                    : u.status === "processing"
                      ? "Checking photo"
                      : `Uploading, ${u.progress}%`
              }
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- a local blob: preview */}
              <img src={u.preview} alt="" className={cn("size-full object-cover", u.status === "failed" ? "opacity-40 grayscale" : "opacity-50 blur-[1px]")} />
              {u.status === "failed" ? (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 p-2 text-center">
                  <AlertCircleIcon className="size-5 text-destructive" />
                  <span className="line-clamp-2 text-[11px] font-medium leading-tight" title={u.error}>{u.error}</span>
                  <div className="flex gap-1">
                    <TileButton label="Retry upload" onClick={() => retry(u)}>
                      <RotateCwIcon />
                    </TileButton>
                    <TileButton label="Remove" onClick={() => discard(u.key)}>
                      <XIcon />
                    </TileButton>
                  </div>
                </div>
              ) : (
                <>
                  <div className="absolute inset-x-2 bottom-2 h-1.5 overflow-hidden rounded-full bg-black/30">
                    <motion.div className="h-full bg-primary" animate={{ width: `${u.progress}%` }} transition={{ ease: "linear", duration: 0.15 }} />
                  </div>
                  <span className="absolute inset-0 grid place-items-center text-xs font-medium tabular-nums">
                    {u.status === "queued" ? (
                      "Waiting…"
                    ) : u.status === "processing" ? (
                      <span className="flex flex-col items-center gap-1">
                        <Spinner />
                        Checking…
                      </span>
                    ) : u.progress < 100 ? (
                      `${u.progress}%`
                    ) : (
                      <Spinner />
                    )}
                  </span>
                </>
              )}
            </motion.div>
          ))}
        </AnimatePresence>

        {Array.from({ length: Math.max(0, free) }, (_, i) =>
          i === 0 ? (
            <button
              key="add"
              type="button"
              onClick={() => input.current?.click()}
              className="grid aspect-square place-items-center rounded-lg border-2 border-dashed text-muted-foreground transition-colors hover:border-primary hover:text-primary focus-visible:border-primary focus-visible:outline-none"
            >
              <span className="grid place-items-center gap-1 text-xs">
                <ImagePlusIcon className="size-6" />
                {photos.length === 0 && uploading.length === 0 ? "Add photos" : "Add more"}
              </span>
            </button>
          ) : (
            <div key={`empty-${i}`} className="aspect-square rounded-lg border border-dashed opacity-40" aria-hidden />
          ),
        )}
      </div>
      <input ref={input} type="file" accept={TYPES.join(",")} multiple hidden onChange={(e) => pick(e.target.files)} />
      <p className="text-xs text-muted-foreground">
        Pick or drop several at once (up to {MAX}). JPG, PNG or WebP, up to 5 MB each. The first is your profile photo; drag to reorder. Photos are private: only signed-in, verified students see them, through signed links.
      </p>
    </div>
  );
}

function TileButton({ label, children, ...props }: { label: string; children: React.ReactNode } & React.ComponentProps<typeof Button>) {
  return (
    <Button type="button" size="icon-xs" variant="secondary" aria-label={label} title={label} className="size-6 bg-white/85 text-black hover:bg-white" {...props}>
      {children}
    </Button>
  );
}
