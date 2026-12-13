import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { HeaderNav } from "./header-nav";
import { Logo } from "./logo";
import { ThemeToggle } from "./theme-toggle";

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b bg-background/70 backdrop-blur supports-[backdrop-filter]:bg-background/60">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4">
        <Logo />
        <nav className="flex items-center gap-1">
          {/* usePathname() on a dynamic route (/u/[id]) needs its own boundary (cacheComponents). */}
          <Suspense fallback={<Skeleton className="h-8 w-28" />}>
            <HeaderNav />
          </Suspense>
          <ThemeToggle />
        </nav>
      </div>
    </header>
  );
}
