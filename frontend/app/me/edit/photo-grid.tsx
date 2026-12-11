"use client";

import { ChevronLeftIcon, ChevronRightIcon, ImagePlusIcon, StarIcon, Trash2Icon } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import Image from "next/image";
import { useRef, useState } from "react";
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
type Uploading = { key: string; preview: string; progress: number };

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
      else reject(new Error(body.error?.message ?? "The file didn't upload. Please try again."));
    };
    xhr.onerror = () => reject(new Error("Can't reach the upload server. Check your internet and try again."));
    xhr.send(form);
  });
}

export function PhotoGrid({ photos, onChange }: { photos: Photo[]; onChange: (patch: Partial<MyProfile>) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState<Uploading[]>([]);
  const [busy, setBusy] = useState<string | null>(null); // photo id being deleted, or "order"
  const [dragId, setDragId] = useState<string | null>(null);
  const free = MAX - photos.length - uploading.length;

  async function uploadOne(file: File) {
    if (!TYPES.includes(file.type)) return toast.error(`${file.name}: photos must be JPG, PNG or WebP.`);
    if (file.size > MAX_BYTES) return toast.error(`${file.name} is over 5 MB. Try a smaller one.`);
    const key = crypto.randomUUID();
    const preview = URL.createObjectURL(file);
    setUploading((u) => [...u, { key, preview, progress: 0 }]);
    const progress = (p: number) => setUploading((u) => u.map((x) => (x.key === key ? { ...x, progress: p } : x)));
    try {
      const signed = await api<Signed>("/uploads/sign", { method: "POST", body: { kind: "photo" } });
      const up = await uploadToCloudinary(signed, file, progress);
      const done = await api<{ photos: Photo[]; completion: Completion }>("/uploads/confirm", {
        method: "POST",
        body: { publicId: up.public_id, version: up.version, signature: up.signature },
      });
      onChange({ photos: done.photos, completion: done.completion });
      toast.success("Looking good! 📸");
    } catch (err) {
      toast.error(err instanceof Error && !("status" in err) ? err.message : errorText(err));
    } finally {
      setUploading((u) => u.filter((x) => x.key !== key));
      URL.revokeObjectURL(preview);
    }
  }

  function pick(files: FileList | null) {
    const list = Array.from(files ?? []);
    if (list.length > free) toast.info(`Only ${free} more ${free === 1 ? "photo fits" : "photos fit"}; the rest were skipped.`);
    list.slice(0, Math.max(0, free)).forEach(uploadOne);
    if (input.current) input.current.value = "";
  }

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
    const ids = photos.map((p) => p.id).filter((x) => x !== id);
    ids.splice(Math.max(0, Math.min(to, ids.length)), 0, id);
    if (ids.join() !== photos.map((p) => p.id).join()) reorder(ids);
  };

  async function remove(id: string) {
    setBusy(id);
    try {
      const next = await api<MyProfile>(`/me/photos/${id}`, { method: "DELETE" });
      onChange({ photos: next.photos, completion: next.completion });
      toast.success("Photo deleted, for good.");
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 gap-3 sm:grid-cols-5">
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
                draggable={busy === null}
                onDragStart={() => setDragId(p.id)}
                onDragEnd={() => setDragId(null)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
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
                    <TileButton label="Move left" onClick={() => move(p.id, i - 1)} disabled={busy !== null}>
                      <ChevronLeftIcon />
                    </TileButton>
                  )}
                  {i < photos.length - 1 && (
                    <TileButton label="Move right" onClick={() => move(p.id, i + 1)} disabled={busy !== null}>
                      <ChevronRightIcon />
                    </TileButton>
                  )}
                  {i > 0 && (
                    <TileButton label="Make profile photo" onClick={() => move(p.id, 0)} disabled={busy !== null}>
                      <StarIcon />
                    </TileButton>
                  )}
                </div>
                <TileButton label="Delete photo" onClick={() => remove(p.id)} disabled={busy !== null}>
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
              className="relative aspect-square overflow-hidden rounded-lg border"
              aria-busy
              aria-label={`Uploading, ${u.progress}%`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- a local blob: preview */}
              <img src={u.preview} alt="" className="size-full object-cover opacity-50 blur-[1px]" />
              <div className="absolute inset-x-2 bottom-2 h-1.5 overflow-hidden rounded-full bg-black/30">
                <motion.div className="h-full bg-primary" animate={{ width: `${u.progress}%` }} transition={{ ease: "linear", duration: 0.15 }} />
              </div>
              <span className="absolute inset-0 grid place-items-center text-xs font-medium tabular-nums">
                {u.progress < 100 ? `${u.progress}%` : <Spinner />}
              </span>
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
                {photos.length === 0 && uploading.length === 0 ? "Add profile photo" : "Add photo"}
              </span>
            </button>
          ) : (
            <div key={`empty-${i}`} className="aspect-square rounded-lg border border-dashed opacity-40" aria-hidden />
          ),
        )}
      </div>
      <input ref={input} type="file" accept={TYPES.join(",")} multiple hidden onChange={(e) => pick(e.target.files)} />
      <p className="text-xs text-muted-foreground">
        JPG, PNG or WebP, up to 5 MB. Photos are private: only signed-in, verified students see them, through signed links.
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
