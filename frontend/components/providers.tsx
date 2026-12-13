"use client";

import { MotionConfig } from "motion/react";
import { ThemeProvider } from "next-themes";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { RealtimeProvider } from "@/lib/realtime";

/** Client-side providers for the whole app. */
export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
      {/* Animations follow the OS "reduce motion" setting (D-017 rule 4). */}
      <MotionConfig reducedMotion="user" transition={{ duration: 0.25, ease: "easeOut" }}>
        <RealtimeProvider>
          <TooltipProvider>{children}</TooltipProvider>
        </RealtimeProvider>
        <Toaster richColors position="top-center" />
      </MotionConfig>
    </ThemeProvider>
  );
}
