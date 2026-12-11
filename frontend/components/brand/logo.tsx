import Link from "next/link";
import { cn } from "@/lib/utils";

export function Logo({ className }: { className?: string }) {
  return (
    <Link href="/" className={cn("group inline-flex items-center gap-1.5 font-bold tracking-tight", className)}>
      <span className="grid size-7 place-items-center rounded-lg bg-primary text-primary-foreground transition-transform group-hover:scale-110 group-hover:-rotate-6">
        ♥
      </span>
      <span>
        Only<span className="text-gradient-love">SUST</span>
      </span>
    </Link>
  );
}
