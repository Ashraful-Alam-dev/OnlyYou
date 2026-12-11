import { CameraIcon, GhostIcon, MailIcon, MessageCircleIcon, PhoneIcon, SendIcon, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export type Contacts = {
  phone?: string | null;
  email?: string | null;
  whatsapp?: string | null;
  instagram?: string | null;
  telegram?: string | null;
  snapchat?: string | null;
};

type Row = { key: keyof Contacts; label: string; icon: LucideIcon; href: (v: string) => string; show: (v: string) => string; web: boolean };

// lucide dropped brand logos, so these stand in: a camera for Instagram, a paper plane for Telegram,
// Snapchat's ghost.
const ROWS: Row[] = [
  { key: "phone", label: "Call", icon: PhoneIcon, href: (v) => `tel:${v}`, show: (v) => v, web: false },
  { key: "email", label: "Email", icon: MailIcon, href: (v) => `mailto:${v}`, show: (v) => v, web: false },
  { key: "whatsapp", label: "WhatsApp", icon: MessageCircleIcon, href: (v) => `https://wa.me/${v.replace(/\D/g, "")}`, show: (v) => v, web: true },
  { key: "instagram", label: "Instagram", icon: CameraIcon, href: (v) => `https://instagram.com/${encodeURIComponent(v)}`, show: (v) => `@${v}`, web: true },
  { key: "telegram", label: "Telegram", icon: SendIcon, href: (v) => `https://t.me/${encodeURIComponent(v)}`, show: (v) => `@${v}`, web: true },
  { key: "snapchat", label: "Snapchat", icon: GhostIcon, href: (v) => `https://snapchat.com/add/${encodeURIComponent(v)}`, show: (v) => `@${v}`, web: true },
];

export const hasContacts = (c: Contacts) => ROWS.some((r) => !!c[r.key]);

/** Tap-to-open rows for every contact detail that is filled. Nothing at all when none is. */
export function ContactLinks({ contacts, className }: { contacts: Contacts; className?: string }) {
  const rows = ROWS.flatMap((r) => {
    const value = contacts[r.key];
    return value ? [{ ...r, value }] : [];
  });
  if (rows.length === 0) return null;
  return (
    <ul className={cn("grid gap-2 sm:grid-cols-2", className)}>
      {rows.map(({ key, label, icon: Icon, href, show, web, value }) => (
        <li key={key}>
          <a
            href={href(value)}
            {...(web ? { target: "_blank", rel: "noopener noreferrer" } : {})}
            className="flex items-center gap-3 rounded-lg border p-2.5 text-left text-sm transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
              <Icon className="size-4" />
            </span>
            <span className="min-w-0">
              <span className="block text-xs text-muted-foreground">{label}</span>
              <span className="block truncate font-medium">{show(value)}</span>
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}
