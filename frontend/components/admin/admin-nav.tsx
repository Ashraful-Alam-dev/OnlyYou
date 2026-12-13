"use client";

import { Activity, Building2, Flag, LayoutDashboard, ScrollText, Users } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { buttonVariants } from "@/components/ui/button";

const LINKS = [
  { href: "/admin", label: "Dashboard", icon: LayoutDashboard },
  { href: "/admin/reports", label: "Reports", icon: Flag },
  { href: "/admin/users", label: "Users", icon: Users },
];

/** Less used: small links at the end of the bar. */
const MORE = [
  { href: "/admin/universities", label: "Universities", icon: Building2 },
  { href: "/admin/audit", label: "Activity", icon: ScrollText },
  { href: "/status", label: "Status", icon: Activity },
];

/** The admin section tabs; the current page is highlighted. */
export function AdminNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Admin" className="flex gap-1 overflow-x-auto">
      {LINKS.map(({ href, label, icon: Icon }) => {
        const active = href === "/admin" ? pathname === href : pathname.startsWith(href);
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={buttonVariants({ variant: active ? "secondary" : "ghost", size: "sm" })}
          >
            <Icon /> {label}
          </Link>
        );
      })}
      <span className="ml-auto flex gap-1">
        {MORE.map(({ href, label, icon: Icon }) => (
          <Link
            key={href}
            href={href}
            aria-current={pathname.startsWith(href) ? "page" : undefined}
            className={buttonVariants({ variant: pathname.startsWith(href) ? "secondary" : "ghost", size: "xs", className: "text-muted-foreground" })}
          >
            <Icon /> {label}
          </Link>
        ))}
      </span>
    </nav>
  );
}
